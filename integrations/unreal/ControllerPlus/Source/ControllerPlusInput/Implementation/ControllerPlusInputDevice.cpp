#include "ControllerPlusInputDevice.h"
#include "IWebSocket.h"
#include "WebSocketsModule.h"
#include "Modules/ModuleManager.h"
#include "GenericPlatform/GenericApplicationMessageHandler.h"
#include "GenericPlatform/GenericPlatformInputDeviceMapper.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Containers/StringConv.h"

static FString Encode(const TSharedRef<FJsonObject>& Object)
{
    FString Result; TSharedRef<TJsonWriter<>> Writer = TJsonWriterFactory<>::Create(&Result);
    FJsonSerializer::Serialize(Object, Writer); return Result;
}
FControllerPlusInputDevice::FControllerPlusInputDevice(const TSharedRef<FGenericApplicationMessageHandler>& Handler) : MessageHandler(Handler) {}
FControllerPlusInputDevice::~FControllerPlusInputDevice() { Close(); }
bool FControllerPlusInputDevice::Connect(const FString& InEndpoint, const FString& InRoom, const FString& InToken)
{
    Close();
    if (!(InEndpoint.StartsWith(TEXT("ws://")) || InEndpoint.StartsWith(TEXT("wss://"))) || InEndpoint.Len() > 2048 || InToken.Len() > 256) return false;
    Endpoint=InEndpoint; Room=InRoom; Token=InToken; bClosed=false; Retry=0; Open(); return true;
}
void FControllerPlusInputDevice::Open()
{
    ClearOutgoing();
    bReady=false;bHasRoster=false;bSnapshotPending=false;PendingInputs.Empty();
    if(Socket.IsValid()){Socket->OnMessageSent().Clear();Socket->OnMessage().Clear();Socket->OnClosed().Clear();Socket->OnConnectionError().Clear();Socket->OnConnected().Clear();Socket->Close();Socket.Reset();}
    const int32 Epoch=Generation.Increment();
    const auto SentBytes=MakeShared<FThreadSafeCounter, ESPMode::ThreadSafe>();OutgoingBytes=SentBytes;
    Socket=FModuleManager::LoadModuleChecked<FWebSocketsModule>(TEXT("WebSockets")).CreateWebSocket(Endpoint);
    TWeakPtr<FControllerPlusInputDevice> Weak=AsShared();
    Socket->OnMessageSent().AddLambda([SentBytes](const FString& Message) {
        FTCHARToUTF8 Utf8(*Message);SentBytes->Subtract(Utf8.Length());
    });
    Socket->OnConnected().AddLambda([Weak, Epoch]() {
        if(auto Self=Weak.Pin()){Self->Pending.Increment();Self->Incoming.Enqueue(FQueuedFrame(Epoch,TEXT("{\"type\":\"transport-open\"}")));}
    });
    // Phones keep sending while a level loads: four moving sticks are about 250 messages a second.
    Socket->OnMessage().AddLambda([Weak, Epoch](const FString& Message) { if (auto Self=Weak.Pin()) if (Self->Generation.GetValue()==Epoch && Message.Len() <= 262144 && Self->Pending.GetValue() < 8192) { Self->Pending.Increment(); Self->Incoming.Enqueue(FQueuedFrame(Epoch,Message)); } });
    Socket->OnClosed().AddLambda([Weak, Epoch](int32, const FString&, bool) { if (auto Self=Weak.Pin()) { Self->Pending.Increment(); Self->Incoming.Enqueue(FQueuedFrame(Epoch,TEXT("{\"type\":\"transport-closed\"}"))); } });
    Socket->OnConnectionError().AddLambda([Weak, Epoch](const FString&) { if (auto Self=Weak.Pin()) { Self->Pending.Increment(); Self->Incoming.Enqueue(FQueuedFrame(Epoch,TEXT("{\"type\":\"transport-closed\"}"))); } });
    Socket->Connect();
}
void FControllerPlusInputDevice::Handle(const FString& Json,double ArrivalMs)
{
    TSharedPtr<FJsonObject> Frame; if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),Frame) || !Frame.IsValid()) return;
    FString Type; if (!Frame->TryGetStringField(TEXT("type"),Type)) return;
    if(Type==TEXT("transport-open")){auto Hello=MakeShared<FJsonObject>();Hello->SetNumberField(TEXT("v"),1);Hello->SetStringField(TEXT("type"),TEXT("hello"));Hello->SetStringField(TEXT("role"),TEXT("host"));Hello->SetStringField(TEXT("room"),Room);Hello->SetStringField(TEXT("token"),Token);TArray<TSharedPtr<FJsonValue>> Offered;for(const TCHAR* Name:{TEXT("input-time"),TEXT("surface-patch"),TEXT("motion-state"),TEXT("view-result")})Offered.Add(MakeShared<FJsonValueString>(Name));Hello->SetArrayField(TEXT("features"),Offered);SendText(Encode(Hello),true);return;}
    if (Type==TEXT("transport-closed")) { bReady=false; DisconnectPhones(); ClearOutgoing(); if (!bClosed) RetryAt=FPlatformTime::Seconds()+FMath::Min(5.0,0.4*FMath::Pow(1.5,Retry++))*FMath::FRandRange(0.5,1.0); return; } // Quick at first, then slower. Half of the wait is random, so games do not all come back in the same instant after a relay update.
    double Version=0; if (!Frame->TryGetNumberField(TEXT("v"),Version) || Version!=1) return;
    if (Type==TEXT("welcome")) { bReady=true;bSnapshotPending=true;Features.Reset();const TArray<TSharedPtr<FJsonValue>>* Accepted=nullptr;if(Frame->TryGetArrayField(TEXT("features"),Accepted))for(const auto& Value:*Accepted){FString Feature;if(Value.IsValid()&&Value->TryGetString(Feature)&&(Feature==TEXT("input-time")||Feature==TEXT("surface-patch")||Feature==TEXT("motion-state")||Feature==TEXT("view-result")))Features.Add(Feature);}Retry=0;RetryAt=0;auto Event=MakeShared<FJsonObject>();Event->SetStringField(TEXT("type"),TEXT("connection"));Event->SetBoolField(TEXT("connected"),true);QueueLifecycle(Event); }
    else if (Type==TEXT("state") && bReady) Reconcile(Frame);
    else if(Type==TEXT("ping")){double At=0;if(Frame->TryGetNumberField(TEXT("at"),At)&&FMath::IsFinite(At)&&Socket.IsValid()){auto Pong=MakeShared<FJsonObject>();Pong->SetNumberField(TEXT("v"),1);Pong->SetStringField(TEXT("type"),TEXT("pong"));Pong->SetNumberField(TEXT("at"),At);SendText(Encode(Pong),true);}}
    else if (Type==TEXT("device-input")) {
        FString Id; const TSharedPtr<FJsonObject>* Input=nullptr; const TArray<TSharedPtr<FJsonValue>>* Axes=nullptr; const TArray<TSharedPtr<FJsonValue>>* Buttons=nullptr;
        if (!bReady || !Frame->TryGetStringField(TEXT("playerId"),Id) || Id.IsEmpty() || !Frame->TryGetObjectField(TEXT("input"),Input) || !Input || !(*Input)->TryGetArrayField(TEXT("axes"),Axes) || !(*Input)->TryGetArrayField(TEXT("buttons"),Buttons) || Axes->Num()!=4 || Buttons->Num()!=16) return;
        float A[4], B[16];
        for (int32 I=0;I<4;I++) { double V; if (!(*Axes)[I]->TryGetNumber(V) || !FMath::IsFinite(V) || FMath::Abs(V)>1) return; A[I]=static_cast<float>(V); }
        for (int32 I=0;I<16;I++) { double V; if (!(*Buttons)[I]->TryGetNumber(V) || !FMath::IsFinite(V) || V<0 || V>1) return; B[I]=static_cast<float>(V); }
        if (!bHasRoster) { if(PendingInputs.Num()<256){FQueuedFrame Queued;Queued.Json=Json;Queued.ArrivalMs=ArrivalMs;PendingInputs.Add(Id,Queued);}return; }
        const FControllerPlusPlayer* Player=Roster.Find(Id);
        if(!Player || !Player->bConnected || !AddPhone(Id))return;
        FPhone& Phone=Phones[Id];double InputTimeMs=ArrivalMs;
        if(Features.Contains(TEXT("input-time"))&&(Frame->HasField(TEXT("time"))||Frame->HasField(TEXT("at")))){
            const bool bHost=Frame->HasField(TEXT("time"));double Stamp=0,Seq=0,Wire=0;
            if((bHost&&Frame->HasField(TEXT("at")))||!Frame->TryGetNumberField(bHost?TEXT("time"):TEXT("at"),Stamp)||!FMath::IsFinite(Stamp)||Stamp<0||Stamp>9007199254740991.0)return;
            const bool bSequenced=Frame->HasField(TEXT("seq"));Frame->TryGetNumberField(TEXT("wire"),Wire);const bool bWire=Wire==1;
            if(bSequenced&&(!Frame->TryGetNumberField(TEXT("seq"),Seq)||!FMath::IsFinite(Seq)||Seq<0||Seq>9007199254740991.0||FMath::Fmod(Seq,1.0)!=0||(bWire&&Seq>65535)))return;
            const int32 Kind=bHost?1:2;if(Phone.ClockKind!=Kind){Phone.Clock=FControllerPlusInputClock();Phone.ClockKind=Kind;}
            InputTimeMs=Phone.Clock.Sample(Stamp,ArrivalMs,bSequenced,Seq,bWire);
        }
        Phone.InputTimeMs=InputTimeMs;
        auto Event=MakeShared<FJsonObject>();Event->SetStringField(TEXT("type"),TEXT("input"));Event->SetStringField(TEXT("playerId"),Id);Event->SetObjectField(TEXT("input"),*Input);Event->SetNumberField(TEXT("time"),InputTimeMs);QueueControllerEvent(Event);
        FMemory::Memcpy(Phone.Axes,A,sizeof(A)); FMemory::Memcpy(Phone.Buttons,B,sizeof(B)); Phone.LastSeen=ArrivalMs/1000.0; Phone.Dirty=true;
    } else if (Type==TEXT("device-left")) {
        FString Id; if (Frame->TryGetStringField(TEXT("playerId"),Id)) {
            PendingInputs.Remove(Id);RemovePhone(Id);
            if(FControllerPlusPlayer* Player=Roster.Find(Id))if(Player->bConnected){Player->bConnected=false;Player->bReserved=true;Player->bMotionKnown=false;Player->Tilt.Empty();Player->bReceiving=false;Lifecycle(TEXT("leave"),*Player);}
        }
    } else if (Type==TEXT("join-token")) {
        auto Event=MakeShared<FJsonObject>();FString Value;
        Event->SetStringField(TEXT("type"),TEXT("invitation"));
        if(Frame->TryGetStringField(TEXT("token"),Value))Event->SetStringField(TEXT("token"),Value);
        Value.Empty();Frame->TryGetStringField(TEXT("joinURL"),Value);Event->SetStringField(TEXT("joinURL"),Value);QueueLifecycle(Event);
    } else if(Type==TEXT("status")&&bReady&&Features.Contains(TEXT("motion-state"))){
        FString Id,Tilt;bool Receiving=false;const TSharedPtr<FJsonObject>* Motion=nullptr;
        if(!Frame->TryGetStringField(TEXT("playerId"),Id)||Id.IsEmpty()||!Frame->TryGetObjectField(TEXT("motion"),Motion)||!Motion||!(*Motion)->TryGetStringField(TEXT("tilt"),Tilt)||!(*Motion)->TryGetBoolField(TEXT("receiving"),Receiving)||
           (Tilt!=TEXT("on")&&Tilt!=TEXT("off")&&Tilt!=TEXT("needs-permission")&&Tilt!=TEXT("denied")&&Tilt!=TEXT("unavailable")))return;
        auto* Player=Roster.Find(Id);if(bHasRoster&&(!Player||!Player->bConnected))return;
        FControllerPlusPlayer State;State.bMotionKnown=true;State.Tilt=Tilt;State.bReceiving=Receiving;MotionStates.Add(Id,State);
        if(Player){Player->bMotionKnown=true;Player->Tilt=Tilt;Player->bReceiving=Receiving;}
        QueueControllerEvent(Frame.ToSharedRef());
    } else if(Type==TEXT("view-result")&&bReady&&Features.Contains(TEXT("view-result"))){
        FString Id,ViewId,Status;
        if(Frame->TryGetStringField(TEXT("playerId"),Id)&&!Id.IsEmpty()&&Frame->TryGetStringField(TEXT("id"),ViewId)&&!ViewId.IsEmpty()&&ViewId.Len()<=64&&Frame->TryGetStringField(TEXT("status"),Status)&&(Status==TEXT("shown")||Status==TEXT("fallback")||Status==TEXT("unsupported")))QueueControllerEvent(Frame.ToSharedRef());
    } else if (Type==TEXT("player-event")) { if (Events.Num()<256) Events.Add(Json); }
    else if (Type==TEXT("error")) { FString Code; Frame->TryGetStringField(TEXT("code"),Code); if (Code==TEXT("unauthorized") || Code==TEXT("room_expired")) Close(); }
}
void FControllerPlusInputDevice::Tick(float)
{
    FQueuedFrame Message; while (Incoming.Dequeue(Message)) { Pending.Decrement();if(Message.Epoch==Generation.GetValue())Handle(Message.Json,Message.ArrivalMs); }
    double Now=FPlatformTime::Seconds();
    for (auto& Item:Phones) if (Now-Item.Value.LastSeen>1) { FMemory::Memzero(Item.Value.Axes);FMemory::Memzero(Item.Value.Buttons);Item.Value.Dirty=true; }
    if (!bClosed && !bReady && RetryAt>0 && Now>=RetryAt) { RetryAt=0;Open(); }
    FlushReadouts();
    FlushOutgoing();
}
void FControllerPlusInputDevice::SendControllerEvents()
{
    const FName Keys[16]={FGamepadKeyNames::FaceButtonBottom,FGamepadKeyNames::FaceButtonRight,FGamepadKeyNames::FaceButtonLeft,FGamepadKeyNames::FaceButtonTop,FGamepadKeyNames::LeftShoulder,FGamepadKeyNames::RightShoulder,FGamepadKeyNames::LeftTriggerThreshold,FGamepadKeyNames::RightTriggerThreshold,FGamepadKeyNames::SpecialLeft,FGamepadKeyNames::SpecialRight,FGamepadKeyNames::LeftThumb,FGamepadKeyNames::RightThumb,FGamepadKeyNames::DPadUp,FGamepadKeyNames::DPadDown,FGamepadKeyNames::DPadLeft,FGamepadKeyNames::DPadRight};
    const FName AxisKeys[6]={FGamepadKeyNames::LeftAnalogX,FGamepadKeyNames::LeftAnalogY,FGamepadKeyNames::RightAnalogX,FGamepadKeyNames::RightAnalogY,FGamepadKeyNames::LeftTriggerAnalog,FGamepadKeyNames::RightTriggerAnalog};
    for (auto& Item:Phones) { FPhone& P=Item.Value; if (!P.Dirty) continue;
        FPlatformUserId User=P.User; FInputDeviceId Device=P.Device;
        if (!User.IsValid() || !Device.IsValid()) continue;
        for (int32 I=0;I<16;I++) { bool Down=P.Buttons[I]>0.5f; if (Down!=P.SentButtons[I]) { if(Down)MessageHandler->OnControllerButtonPressed(Keys[I],User,Device,false);else MessageHandler->OnControllerButtonReleased(Keys[I],User,Device,false);P.SentButtons[I]=Down; } }
        const float Values[6]={P.Axes[0],-P.Axes[1],P.Axes[2],-P.Axes[3],P.Buttons[6],P.Buttons[7]};
        for (int32 I=0;I<6;I++) if (Values[I]!=P.SentAxes[I]) { MessageHandler->OnControllerAnalog(AxisKeys[I],User,Device,Values[I]);P.SentAxes[I]=Values[I]; }
        P.Dirty=false;
    }
}
void FControllerPlusInputDevice::Neutralize() { for(auto& P:Phones){FMemory::Memzero(P.Value.Axes);FMemory::Memzero(P.Value.Buttons);P.Value.Dirty=true;}SendControllerEvents(); }
void FControllerPlusInputDevice::Close() { Generation.Increment();bClosed=true;bReady=false;RetryAt=0;DisconnectPhones();ClearOutgoing();Roster.Empty();PendingInputs.Empty();if(Socket.IsValid()){Socket->OnMessageSent().Clear();Socket->OnMessage().Clear();Socket->OnClosed().Clear();Socket->OnConnectionError().Clear();Socket->OnConnected().Clear();Socket->Close();Socket.Reset();}FQueuedFrame Ignored;while(Incoming.Dequeue(Ignored)){Pending.Decrement();}Token.Empty();Endpoint.Empty();Room.Empty();Events.Reset();ControllerEvents.Reset();LifecycleEvents.Reset(); }
TArray<FString> FControllerPlusInputDevice::Players() const { TArray<FString> Result;Phones.GenerateKeyArray(Result);return Result; }
void FControllerPlusInputDevice::Assign(const FString& PlayerId,int32 Index) { if(Index<0||Index>15)return;if(FPhone* P=Phones.Find(PlayerId)){FMemory::Memzero(P->Axes);FMemory::Memzero(P->Buttons);P->Dirty=true;SendControllerEvents();auto& Mapper=IPlatformInputDeviceMapper::Get();const auto User=Mapper.GetPlatformUserForUserIndex(Index);if(!User.IsValid())return;if(Mapper.Internal_ChangeInputDeviceUserMapping(P->Device,User,P->User)){P->User=User;P->Index=Index;}P->Dirty=true;} }
bool FControllerPlusInputDevice::SendCommand(const FString& Command,const TSharedRef<FJsonObject>& Payload)
{
    if(!bReady||!Socket.IsValid()||!Socket->IsConnected())return false;
    auto Frame=MakeShared<FJsonObject>();Frame->SetNumberField(TEXT("v"),1);Frame->SetStringField(TEXT("type"),TEXT("command"));Frame->SetStringField(TEXT("command"),Command);Frame->SetObjectField(TEXT("payload"),Payload);
    FString Json=Encode(Frame);FTCHARToUTF8 Utf8(*Json);if(Utf8.Length()>16384)return false;
    FString Mode;Payload->TryGetStringField(TEXT("mode"),Mode);
    const bool Priority=Command==TEXT("remove")||(Command==TEXT("feedback")&&Mode==TEXT("stop"));
    auto& Queue=Priority?PriorityOutgoing:Outgoing;
    if(Queue.Num()>=(Priority?16:112))return false;
    FString PlayerId, Channel;
    Payload->TryGetStringField(TEXT("playerId"),PlayerId);
    Payload->TryGetStringField(TEXT("channel"),Channel);
    // A queued cue can start both sound and vibration. Cancel it if either is stopped;
    // vibration-only starts survive a sound stop. Later starts remain in wire order.
    if(Command==TEXT("feedback")&&Mode==TEXT("stop"))
        for(int32 Index=Outgoing.Num()-1;Index>=0;--Index)
        {
            const auto& Earlier=Outgoing[Index];
            if(Earlier.PlayerId==PlayerId&&(Earlier.Mode==TEXT("cue")||Channel!=TEXT("sound")&&(Earlier.Mode==TEXT("rumble")||Earlier.Mode==TEXT("haptic"))))Outgoing.RemoveAt(Index);
        }
    FOutgoing Queued;Queued.Json=MoveTemp(Json);
    if(Command==TEXT("feedback")||Command==TEXT("haptic")){Queued.PlayerId=PlayerId;Queued.Mode=Command==TEXT("haptic")?TEXT("haptic"):Mode;}
    Queue.Add(MoveTemp(Queued));
    if(Command==TEXT("view")||Command==TEXT("remove")){FString Id;if(Payload->TryGetStringField(TEXT("playerId"),Id))Readouts.Remove(Id);}
    FlushOutgoing();return true;
}
bool FControllerPlusInputDevice::SendText(const FString& Json,bool Priority)
{
    if(bClosed||!Socket.IsValid()||!Socket->IsConnected()||!OutgoingBytes.IsValid())return false;
    const double Now=FPlatformTime::Seconds();
    while(OutputTimes.Num()&&Now-OutputTimes[0]>=1)OutputTimes.RemoveAt(0);
    if(OutputTimes.Num()>=(Priority?160:128))return false;
    FTCHARToUTF8 Utf8(*Json);
    if(Utf8.Length()>16384||OutgoingBytes->GetValue()+Utf8.Length()>(Priority?262144:245760))return false;
    OutgoingBytes->Add(Utf8.Length());OutputTimes.Add(Now);Socket->Send(Json);return true;
}
void FControllerPlusInputDevice::FlushOutgoing()
{
    if(!bReady)return;
    while(PriorityOutgoing.Num()||Outgoing.Num())
    {
        const bool Priority=PriorityOutgoing.Num()>0;auto& Queue=Priority?PriorityOutgoing:Outgoing;
        if(!SendText(Queue[0].Json,Priority))break;
        Queue.RemoveAt(0);
    }
}
void FControllerPlusInputDevice::ClearOutgoing()
{
    Readouts.Empty();Outgoing.Empty();PriorityOutgoing.Empty();OutputTimes.Empty();OutgoingBytes.Reset();NextReadoutAt=0;
}
void FControllerPlusInputDevice::FlushReadouts()
{
    const double Now=FPlatformTime::Seconds();if(!bReady||Now<NextReadoutAt)return;
    FString Id;FReadout* Next=nullptr;
    for(auto& Item:Readouts)if(Item.Value.Patch.IsValid()&&Item.Value.Patch->Values.Num()&&Now-Item.Value.SentAt>=0.05&&(!Next||Item.Value.SentAt<Next->SentAt)){Id=Item.Key;Next=&Item.Value;}
    if(!Next)return;
    auto Payload=MakeShared<FJsonObject>();Payload->SetStringField(TEXT("playerId"),Id);Payload->SetObjectField(TEXT("patch"),Next->Patch);
    if(!SendCommand(TEXT("instruments"),Payload))return;
    Next->Patch.Reset();Next->SentAt=Now;NextReadoutAt=Now+0.01;
}
bool FControllerPlusInputDevice::PrivateView(const FString& PlayerId,const FString& Json) { TSharedPtr<FJsonObject> View;if(FTCHARToUTF8(*Json).Length()>14000||!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),View)||!View.IsValid())return false;FString ViewId;if(View->HasField(TEXT("id"))&&(!View->TryGetStringField(TEXT("id"),ViewId)||ViewId.IsEmpty()||ViewId.Len()>64))return false;auto Payload=MakeShared<FJsonObject>();Payload->SetStringField(TEXT("playerId"),PlayerId);Payload->SetObjectField(TEXT("view"),View);return SendCommand(TEXT("view"),Payload); }
bool FControllerPlusInputDevice::InstrumentsJson(const FString& PlayerId,const FString& Json)
{
    TSharedPtr<FJsonObject> Patch;
    if(!bReady||bClosed||PlayerId.IsEmpty()||PlayerId.Len()>64||Json.Len()>12000||!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),Patch)||!Patch.IsValid())return false;
    for(const auto& Field:Patch->Values)
    {
        const FString& Key=Field.Key;const TSharedPtr<FJsonValue>& Value=Field.Value;
        if(Key!=TEXT("rpm")&&Key!=TEXT("shift")&&Key!=TEXT("stall")&&Key!=TEXT("lcd")&&Key!=TEXT("attitude")&&Key!=TEXT("charge"))return false;
        if(!Value.IsValid())return false;
        if(Value->Type==EJson::Null)continue;
        if(Key==TEXT("rpm"))
        {
            if(Value->Type!=EJson::Number)return false;
            const double Rpm=Value->AsNumber();if(!FMath::IsFinite(Rpm)||Rpm<0||Rpm>1)return false;
        }
        else if(Key==TEXT("shift")||Key==TEXT("stall")) { if(Value->Type!=EJson::Boolean)return false; }
        else if(Key==TEXT("lcd"))
        {
            if(Value->Type!=EJson::Array||Value->AsArray().Num()>3)return false;
            for(const auto& Line:Value->AsArray())
            {
                if(!Line.IsValid()||Line->Type!=EJson::String)return false;
                const FString Text=Line->AsString();if(Text.Len()>20)return false;
                for(int32 Index=0;Index<Text.Len();Index++)if(Text[Index]<32||Text[Index]>126)return false;
            }
        }
        else if(Key==TEXT("charge"))
        {
            // The rings round the game's own big buttons: up to four of the seven it can have there, 0 to 1.
            static const TCHAR* const Buttons[]={TEXT("face.south"),TEXT("face.east"),TEXT("face.west"),TEXT("face.north"),TEXT("shoulder.left"),TEXT("shoulder.right"),TEXT("menu.select")};
            if(Value->Type!=EJson::Object)return false;
            const auto Levels=Value->AsObject();if(!Levels.IsValid()||Levels->Values.Num()>4)return false;
            for(const auto& Level:Levels->Values)
            {
                const FString& Button=Level.Key;bool bKnown=false;for(const TCHAR* Name:Buttons)if(Button==Name)bKnown=true;
                if(!bKnown||!Level.Value.IsValid()||Level.Value->Type!=EJson::Number)return false;
                const double Full=Level.Value->AsNumber();if(!FMath::IsFinite(Full)||Full<0||Full>1)return false;
            }
        }
        else
        {
            if(Value->Type!=EJson::Object)return false;
            const auto Angles=Value->AsObject();double Roll,Pitch;
            if(!Angles.IsValid()||Angles->Values.Num()!=2||!Angles->TryGetNumberField(TEXT("roll"),Roll)||!Angles->TryGetNumberField(TEXT("pitch"),Pitch)||
               !FMath::IsFinite(Roll)||!FMath::IsFinite(Pitch)||Roll < -180||Roll>180||Pitch < -90||Pitch>90)return false;
        }
    }
    if(!Readouts.Contains(PlayerId)&&Readouts.Num()>=32)
    {
        FString Idle;for(const auto& Item:Readouts)if(!Item.Value.Patch.IsValid()){Idle=Item.Key;break;}
        if(Idle.IsEmpty())return false;Readouts.Remove(Idle);
    }
    auto& Entry=Readouts.FindOrAdd(PlayerId);if(!Entry.Patch.IsValid())Entry.Patch=MakeShared<FJsonObject>();
    for(const auto& Field:Patch->Values)Entry.Patch->SetField(Field.Key,Field.Value);
    return true;
}
bool FControllerPlusInputDevice::PublicState(const FString& Json) { TSharedPtr<FJsonObject> State;if(Json.Len()>12000||!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),State)||!State.IsValid())return false;auto Payload=MakeShared<FJsonObject>();Payload->SetObjectField(TEXT("state"),State);return SendCommand(TEXT("state"),Payload); }
TArray<FString> FControllerPlusInputDevice::DrainEvents() { TArray<FString> Result=MoveTemp(Events);Events.Reset();return Result; }
void FControllerPlusInputDevice::Rumble(int32 Index,float Low,float High)
{
    if(!FMath::IsFinite(Low)||!FMath::IsFinite(High))return;
    Low=FMath::Clamp(Low,0.f,1.f);High=FMath::Clamp(High,0.f,1.f);const double Now=FPlatformTime::Seconds();
    for(auto& Item:Phones)if(Item.Value.Index==Index){auto& P=Item.Value;const bool Stop=Low==0&&High==0;
        if(Stop&&P.SentLow==0&&P.SentHigh==0)continue;
        if(!Stop&&(Now-P.LastRumbleAt<0.05||(FMath::Abs(Low-P.SentLow)<0.05&&FMath::Abs(High-P.SentHigh)<0.05&&Now-P.LastRumbleAt<0.2)))continue;
        auto Payload=MakeShared<FJsonObject>();Payload->SetStringField(TEXT("playerId"),Item.Key);Payload->SetStringField(TEXT("mode"),Stop?TEXT("stop"):TEXT("rumble"));
        if(Stop)Payload->SetStringField(TEXT("channel"),TEXT("vibration"));else{Payload->SetNumberField(TEXT("low"),Low);Payload->SetNumberField(TEXT("high"),High);Payload->SetNumberField(TEXT("durationMs"),400);}
        if(SendCommand(TEXT("feedback"),Payload)){P.SentLow=Low;P.SentHigh=High;P.LastRumbleAt=Now;}
    }
}
void FControllerPlusInputDevice::SetChannelValue(int32 Id,FForceFeedbackChannelType,float Value){Rumble(Id,Value,Value);}
void FControllerPlusInputDevice::SetChannelValues(int32 Id,const FForceFeedbackValues& Values){Rumble(Id,FMath::Max(Values.LeftLarge,Values.RightLarge),FMath::Max(Values.LeftSmall,Values.RightSmall));}

bool FControllerPlusInputDevice::FeedbackJson(const FString& PlayerId,const FString& Json) { TSharedPtr<FJsonObject> Payload;if(Json.Len()>12000||!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),Payload)||!Payload.IsValid())return false;Payload->SetStringField(TEXT("playerId"),PlayerId);return SendCommand(TEXT("feedback"),Payload.ToSharedRef()); }
bool FControllerPlusInputDevice::FeedbackCatalogJson(const FString& Json) { TSharedPtr<FJsonObject> Payload;if(Json.Len()>12000||!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),Payload)||!Payload.IsValid())return false;return SendCommand(TEXT("feedback-catalog"),Payload.ToSharedRef()); }

bool FControllerPlusInputDevice::AddPhone(const FString& Id)
{
    if(Phones.Contains(Id))return true;
    if(Phones.Num()>=16)return false;
    FPhone Phone;
    while(Phone.Index<16){
        bool Used=false;
        for(const auto& Existing:Phones)if(Existing.Value.Index==Phone.Index)Used=true;
        if(!Used)break;
        Phone.Index++;
    }
    if(Phone.Index>=16)return false;
    auto& Mapper=IPlatformInputDeviceMapper::Get();
    Phone.User=Mapper.GetPlatformUserForNewlyConnectedDevice(Phone.Index);
    if(!Phone.User.IsValid())Phone.User=Mapper.GetPrimaryPlatformUser();
    Phone.Device=Mapper.AllocateNewInputDeviceId();
    if(!Mapper.Internal_MapInputDeviceToUser(Phone.Device,Phone.User,EInputDeviceConnectionState::Connected))return false;
    Phone.LastSeen=FPlatformTime::Seconds();
    Phone.InputTimeMs=Phone.LastSeen*1000;
    Phones.Add(Id,Phone);return true;
}
void FControllerPlusInputDevice::RemovePhone(const FString& Id)
{
    Readouts.Remove(Id);
    MotionStates.Remove(Id);
    FPhone* Phone=Phones.Find(Id);
    if(!Phone)return;
    FMemory::Memzero(Phone->Axes);FMemory::Memzero(Phone->Buttons);Phone->Dirty=true;
    SendControllerEvents();
    IPlatformInputDeviceMapper::Get().Internal_MapInputDeviceToUser(Phone->Device,Phone->User,EInputDeviceConnectionState::Disconnected);
    Phones.Remove(Id);
}
void FControllerPlusInputDevice::QueueLifecycle(const TSharedRef<FJsonObject>& Event)
{
    if(LifecycleEvents.Num()>=256)LifecycleEvents.RemoveAt(0);
    LifecycleEvents.Add(Encode(Event));
}
void FControllerPlusInputDevice::Lifecycle(const FString& Type,const FControllerPlusPlayer& Player)
{
    auto Event=MakeShared<FJsonObject>();
    Event->SetStringField(TEXT("type"),Type);Event->SetStringField(TEXT("playerId"),Player.Id);Event->SetStringField(TEXT("name"),Player.Name);
    QueueLifecycle(Event);
}
void FControllerPlusInputDevice::DisconnectPhones()
{
    bHasRoster=false;bSnapshotPending=false;PendingInputs.Empty();Features.Reset();MotionStates.Empty();
    Neutralize();
    for(const auto& Item:Phones)IPlatformInputDeviceMapper::Get().Internal_MapInputDeviceToUser(Item.Value.Device,Item.Value.User,EInputDeviceConnectionState::Disconnected);
    Phones.Empty();
    for(auto& Item:Roster)if(Item.Value.bConnected){Item.Value.bConnected=false;Item.Value.bReserved=true;Item.Value.bMotionKnown=false;Item.Value.Tilt.Empty();Item.Value.bReceiving=false;Lifecycle(TEXT("leave"),Item.Value);}
    auto Event=MakeShared<FJsonObject>();Event->SetStringField(TEXT("type"),TEXT("connection"));Event->SetBoolField(TEXT("connected"),false);QueueLifecycle(Event);
}
void FControllerPlusInputDevice::Reconcile(const TSharedPtr<FJsonObject>& Frame)
{
    const TSharedPtr<FJsonObject>* RoomObject=nullptr;
    const TArray<TSharedPtr<FJsonValue>>* Entries=nullptr;
    if(!Frame->TryGetObjectField(TEXT("room"),RoomObject)||!RoomObject||!(*RoomObject)->TryGetArrayField(TEXT("players"),Entries))return;
    TMap<FString,FControllerPlusPlayer> Next;
    for(const auto& Value:*Entries){
        if(!Value.IsValid()||Value->Type!=EJson::Object)return;
        auto Entry=Value->AsObject();FControllerPlusPlayer Player;
        if(!Entry.IsValid()||!Entry->TryGetStringField(TEXT("id"),Player.Id)||Player.Id.IsEmpty()||
           !Entry->TryGetStringField(TEXT("name"),Player.Name)||!Entry->TryGetBoolField(TEXT("connected"),Player.bConnected)||Next.Contains(Player.Id))return;
        Player.bReserved=!Player.bConnected;
        if(Player.bConnected)if(const auto* Motion=MotionStates.Find(Player.Id)){Player.bMotionKnown=Motion->bMotionKnown;Player.Tilt=Motion->Tilt;Player.bReceiving=Motion->bReceiving;}
        Next.Add(Player.Id,Player);
    }
    const auto Previous=Roster;Roster=MoveTemp(Next);bHasRoster=true;
    TArray<FString> Ids;Phones.GenerateKeyArray(Ids);
    for(const FString& Id:Ids){const auto* Player=Roster.Find(Id);if(!Player||!Player->bConnected)RemovePhone(Id);}
    for(const auto& Item:Previous){
        const auto* Player=Roster.Find(Item.Key);
        if(Item.Value.bConnected&&(!Player||!Player->bConnected))Lifecycle(TEXT("leave"),Item.Value);
        if(!Player)Lifecycle(TEXT("removed"),Item.Value);
    }
    for(const auto& Item:Roster)if(Item.Value.bConnected){
        AddPhone(Item.Key);
        const auto* Old=Previous.Find(Item.Key);
        if(!Old||!Old->bConnected)Lifecycle(Old?TEXT("resumed"):TEXT("join"),Item.Value);
    }
    const auto Replay=MoveTemp(PendingInputs);PendingInputs.Empty();
    for(const auto& Item:Replay)Handle(Item.Value.Json,Item.Value.ArrivalMs);
    auto Event=MakeShared<FJsonObject>();
    Event->SetStringField(TEXT("type"),bSnapshotPending?TEXT("snapshot"):TEXT("roster"));
    TArray<TSharedPtr<FJsonValue>> PlayersJson;
    for(const auto& Item:Roster){
        auto Player=MakeShared<FJsonObject>();Player->SetStringField(TEXT("id"),Item.Key);Player->SetStringField(TEXT("name"),Item.Value.Name);
        Player->SetBoolField(TEXT("connected"),Item.Value.bConnected);Player->SetBoolField(TEXT("reserved"),Item.Value.bReserved);
        PlayersJson.Add(MakeShared<FJsonValueObject>(Player));
    }
    Event->SetArrayField(TEXT("players"),PlayersJson);QueueLifecycle(Event);bSnapshotPending=false;
}
TArray<FControllerPlusPlayer> FControllerPlusInputDevice::PlayerRoster() const
{
    TArray<FControllerPlusPlayer> Result;Roster.GenerateValueArray(Result);return Result;
}
TArray<FString> FControllerPlusInputDevice::DrainLifecycle()
{
    TArray<FString> Result=MoveTemp(LifecycleEvents);LifecycleEvents.Reset();return Result;
}
bool FControllerPlusInputDevice::RemovePlayer(const FString& PlayerId)
{
    if(PlayerId.IsEmpty())return false;
    auto Payload=MakeShared<FJsonObject>();Payload->SetStringField(TEXT("playerId"),PlayerId);return SendCommand(TEXT("remove"),Payload);
}

void FControllerPlusInputDevice::QueueControllerEvent(const TSharedRef<FJsonObject>& Event)
{
    if(ControllerEvents.Num()>=256)ControllerEvents.RemoveAt(0);
    ControllerEvents.Add(Encode(Event));
}
TArray<FString> FControllerPlusInputDevice::DrainControllerEvents(){TArray<FString> Result=MoveTemp(ControllerEvents);ControllerEvents.Reset();return Result;}
bool FControllerPlusInputDevice::InputClock(const FString& Id,FControllerPlusClockEstimate& Estimate) const
{
    const auto* Phone=Phones.Find(Id);return Phone&&Phone->Clock.Read(Estimate);
}
bool FControllerPlusInputDevice::InputTime(const FString& Id,double& TimeMs) const
{
    const auto* Phone=Phones.Find(Id);if(!Phone)return false;TimeMs=Phone->InputTimeMs;return true;
}
static bool PatchId(const FString& Id,int32 Max){return !Id.IsEmpty()&&Id.Len()<=Max&&Id!=TEXT("__proto__")&&Id!=TEXT("constructor")&&Id!=TEXT("prototype");}
static bool PatchDisplay(const TSharedPtr<FJsonValue>& Value,bool bMeter)
{
    if(!Value.IsValid()||Value->Type!=EJson::Object)return false;
    for(const auto& Field:Value->AsObject()->Values){
        const FString& Name=Field.Key;const auto& Item=Field.Value;
        if(!Item.IsValid())return false;
        const int32 Max=bMeter&&Name==TEXT("label")?24:!bMeter&&Name==TEXT("text")?120:!bMeter&&Name==TEXT("id")?40:-1;
        if(Max>=0||(!bMeter&&Name==TEXT("tone"))){
            if(Item->Type!=EJson::String)return false;const FString Text=Item->AsString();
            if(Max>=0&&Text.Len()>Max)return false;
            if(Name==TEXT("tone")&&Text!=TEXT("normal")&&Text!=TEXT("good")&&Text!=TEXT("bad")&&Text!=TEXT("alert")&&Text!=TEXT("dim"))return false;
        }else if(bMeter&&(Name==TEXT("value")||Name==TEXT("max"))){
            if(Item->Type!=EJson::Number)return false;const double Number=Item->AsNumber();
            if(!FMath::IsFinite(Number)||Number<(Name==TEXT("max")?1:0)||Number>1e9)return false;
        }else return false;
    }
    return true;
}
bool FControllerPlusInputDevice::PatchSurfaceJson(const FString& PlayerId,const FString& Json)
{
    TSharedPtr<FJsonObject> Patch;FString Surface;
    if(PlayerId.IsEmpty()||!Features.Contains(TEXT("surface-patch"))||FTCHARToUTF8(*Json).Length()>14000||!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json),Patch)||!Patch.IsValid()||!Patch->TryGetStringField(TEXT("surface"),Surface)||!PatchId(Surface,60))return false;
    int32 Count=0;
    for(const auto& Group:Patch->Values){
        if(Group.Key==TEXT("surface"))continue;
        const bool bKeys=Group.Key==TEXT("keys");if(!bKeys&&Group.Key!=TEXT("parts"))return false;
        if(!Group.Value.IsValid()||Group.Value->Type!=EJson::Object)return false;
        for(const auto& Target:Group.Value->AsObject()->Values){
            if(++Count>160||!PatchId(Target.Key,40)||!Target.Value.IsValid()||Target.Value->Type!=EJson::Object)return false;
            for(const auto& Field:Target.Value->AsObject()->Values){
                const FString& Name=Field.Key;const auto& Value=Field.Value;int32 Max=-1;
                if(!bKeys&&Name==TEXT("title"))Max=80;else if(!bKeys&&Name==TEXT("text"))Max=512;else if(!bKeys&&Name==TEXT("sub"))Max=256;
                else if(bKeys&&Name==TEXT("label"))Max=96;else if(bKeys&&Name==TEXT("badge"))Max=12;
                const bool bFlag=bKeys&&(Name==TEXT("selected")||Name==TEXT("disabled")),bTone=bKeys&&Name==TEXT("badgeTone"),bColor=bKeys&&Name==TEXT("color");
                const bool bDisplay=!bKeys&&(Name==TEXT("meter")||Name==TEXT("flash"));
                if((Max<0&&!bFlag&&!bTone&&!bColor&&!bDisplay)||!Value.IsValid())return false;
                if(Value->Type==EJson::Null)continue;
                if(bDisplay){if(!PatchDisplay(Value,Name==TEXT("meter")))return false;continue;}
                if(bFlag){if(Value->Type!=EJson::Boolean)return false;continue;}
                if(Value->Type!=EJson::String)return false;const FString Text=Value->AsString();
                if(Max>=0&&Text.Len()>Max)return false;
                if(bTone&&Text!=TEXT("normal")&&Text!=TEXT("alert")&&Text!=TEXT("good"))return false;
                if(bColor){if((Text.Len()!=7&&Text.Len()!=9)||Text[0]!='#')return false;for(int32 I=1;I<Text.Len();I++)if(!FChar::IsHexDigit(Text[I]))return false;}
            }
        }
    }
    auto Payload=MakeShared<FJsonObject>();Payload->SetStringField(TEXT("playerId"),PlayerId);Payload->SetObjectField(TEXT("patch"),Patch);return SendCommand(TEXT("surface-patch"),Payload);
}
