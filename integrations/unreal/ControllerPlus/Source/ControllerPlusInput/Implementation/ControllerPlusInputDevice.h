#pragma once
#include "CoreMinimal.h"
#include "IInputDevice.h"
#include "GenericPlatform/GenericPlatformInputDeviceMapper.h"
#include "Containers/Queue.h"
#include "HAL/ThreadSafeCounter.h"
#include "ControllerPlusBlueprintLibrary.h"
#include "ControllerPlusInputClock.h"
class IWebSocket;
class FJsonObject;
class FControllerPlusInputDevice : public IInputDevice, public TSharedFromThis<FControllerPlusInputDevice>
{
public:
    explicit FControllerPlusInputDevice(const TSharedRef<FGenericApplicationMessageHandler>& Handler);
    virtual ~FControllerPlusInputDevice() override;
    bool Connect(const FString& Endpoint, const FString& Room, const FString& Token);
    void Close();
    TArray<FString> Players() const;
    TArray<FControllerPlusPlayer> PlayerRoster() const;
    bool Connected() const { return bReady; }
    bool RemovePlayer(const FString& PlayerId);
    TArray<FString> DrainLifecycle();
    void Assign(const FString& PlayerId, int32 Index);
    bool PrivateView(const FString& PlayerId, const FString& Json);
    bool PatchSurfaceJson(const FString& PlayerId, const FString& Json);
    TArray<FString> DrainControllerEvents();
    bool InputClock(const FString& PlayerId, FControllerPlusClockEstimate& Estimate) const;
    bool InputTime(const FString& PlayerId, double& TimeMs) const;
    bool InstrumentsJson(const FString& PlayerId, const FString& Json);
    bool FeedbackJson(const FString& PlayerId, const FString& Json);
    bool FeedbackCatalogJson(const FString& Json);
    bool PublicState(const FString& Json);
    TArray<FString> DrainEvents();
    virtual void Tick(float DeltaTime) override;
    virtual void SendControllerEvents() override;
    virtual void SetMessageHandler(const TSharedRef<FGenericApplicationMessageHandler>& Handler) override { MessageHandler = Handler; }
    virtual bool Exec(UWorld*, const TCHAR*, FOutputDevice&) override { return false; }
    virtual void SetChannelValue(int32 ControllerId, FForceFeedbackChannelType Channel, float Value) override;
    virtual void SetChannelValues(int32 ControllerId, const FForceFeedbackValues& Values) override;
    virtual bool IsGamepadAttached() const override { return Phones.Num() > 0; }
private:
    struct FPhone { FInputDeviceId Device = INPUTDEVICEID_NONE; FPlatformUserId User = PLATFORMUSERID_NONE; float SentLow = -1, SentHigh = -1; double LastRumbleAt = 0; int32 Index = 0; float Axes[4] = {}; float Buttons[16] = {}; float SentAxes[6] = {}; bool SentButtons[16] = {}; double LastSeen = 0, InputTimeMs = 0; FControllerPlusInputClock Clock; int32 ClockKind = 0; bool Dirty = true; };
    TSharedRef<FGenericApplicationMessageHandler> MessageHandler;
    TSharedPtr<IWebSocket> Socket;
    TMap<FString, FPhone> Phones;
    TMap<FString, FControllerPlusPlayer> Roster;
    struct FQueuedFrame { int32 Epoch=0; FString Json; double ArrivalMs=0; FQueuedFrame()=default; FQueuedFrame(int32 InEpoch,const FString& InJson):Epoch(InEpoch),Json(InJson),ArrivalMs(FPlatformTime::Seconds()*1000){} };
    TMap<FString, FQueuedFrame> PendingInputs;
    TQueue<FQueuedFrame, EQueueMode::Mpsc> Incoming;
    struct FReadout { TSharedPtr<FJsonObject> Patch; double SentAt = -1e30; };
    TMap<FString, FReadout> Readouts;
    struct FOutgoing { FString Json, PlayerId, Mode; };
    TArray<FOutgoing> Outgoing, PriorityOutgoing;
    TArray<double> OutputTimes;
    TSharedPtr<FThreadSafeCounter, ESPMode::ThreadSafe> OutgoingBytes;
    double NextReadoutAt = 0;
    TSet<FString> Features;
    TMap<FString, FControllerPlusPlayer> MotionStates;
    TArray<FString> ControllerEvents;
    FThreadSafeCounter Generation;
    FThreadSafeCounter Pending;
    TArray<FString> Events;
    TArray<FString> LifecycleEvents;
    FString Endpoint, Room, Token;
    bool bClosed = true, bReady = false;
    bool bHasRoster = false, bSnapshotPending = false;
    int32 Retry = 0;
    double RetryAt = 0;
    void Open();
    void Handle(const FString& Json, double ArrivalMs);
    void QueueControllerEvent(const TSharedRef<FJsonObject>& Event);
    void Neutralize();
    bool AddPhone(const FString& Id);
    void RemovePhone(const FString& Id);
    void DisconnectPhones();
    void Reconcile(const TSharedPtr<FJsonObject>& Frame);
    void Lifecycle(const FString& Type, const FControllerPlusPlayer& Player);
    void QueueLifecycle(const TSharedRef<FJsonObject>& Event);
    bool SendCommand(const FString& Command, const TSharedRef<FJsonObject>& Payload);
    bool SendText(const FString& Json, bool bPriority);
    void FlushOutgoing();
    void FlushReadouts();
    void ClearOutgoing();
    void Rumble(int32 Index, float Low, float High);
};
