#include "ControllerPlusBlueprintLibrary.h"
#include "ControllerPlusInputModule.h"
#include "ControllerPlusInputDevice.h"
bool UControllerPlusBlueprintLibrary::ConnectGameHost(const FString& Endpoint,const FString& Room,const FString& Token){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->Connect(Endpoint,Room,Token);}
void UControllerPlusBlueprintLibrary::DisconnectGameHost(){auto D=FControllerPlusInputModule::Get().GetDevice();if(D.IsValid())D->Close();}
TArray<FString> UControllerPlusBlueprintLibrary::GetPhonePlayers(){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()?D->Players():TArray<FString>();}
TArray<FControllerPlusPlayer> UControllerPlusBlueprintLibrary::GetPhoneRoster(){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()?D->PlayerRoster():TArray<FControllerPlusPlayer>();}
bool UControllerPlusBlueprintLibrary::IsHostConnected(){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->Connected();}
bool UControllerPlusBlueprintLibrary::RemovePlayer(const FString& Id){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->RemovePlayer(Id);}
TArray<FString> UControllerPlusBlueprintLibrary::DrainLifecycleEvents(){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()?D->DrainLifecycle():TArray<FString>();}
void UControllerPlusBlueprintLibrary::AssignPlayerIndex(const FString& Id,int32 Index){auto D=FControllerPlusInputModule::Get().GetDevice();if(D.IsValid())D->Assign(Id,Index);}
bool UControllerPlusBlueprintLibrary::SetPrivateViewJson(const FString& Id,const FString& Json){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->PrivateView(Id,Json);}
bool UControllerPlusBlueprintLibrary::InstrumentsJson(const FString& Id,const FString& Json){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->InstrumentsJson(Id,Json);}
bool UControllerPlusBlueprintLibrary::PublishStateJson(const FString& Json){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->PublicState(Json);}
TArray<FString> UControllerPlusBlueprintLibrary::DrainPlayerEvents(){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()?D->DrainEvents():TArray<FString>();}

bool UControllerPlusBlueprintLibrary::SendFeedbackJson(const FString& Id,const FString& Json){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->FeedbackJson(Id,Json);}
bool UControllerPlusBlueprintLibrary::RegisterFeedbackCatalogJson(const FString& Json){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->FeedbackCatalogJson(Json);}

bool UControllerPlusBlueprintLibrary::PatchSurfaceJson(const FString& Id,const FString& Json){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->PatchSurfaceJson(Id,Json);}
TArray<FString> UControllerPlusBlueprintLibrary::DrainControllerEvents(){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()?D->DrainControllerEvents():TArray<FString>();}
bool UControllerPlusBlueprintLibrary::GetInputClock(const FString& Id,FControllerPlusClockEstimate& Estimate){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->InputClock(Id,Estimate);}
bool UControllerPlusBlueprintLibrary::GetLastInputTime(const FString& Id,double& TimeMs){auto D=FControllerPlusInputModule::Get().GetDevice();return D.IsValid()&&D->InputTime(Id,TimeMs);}
double UControllerPlusBlueprintLibrary::InputNowMs(){return FPlatformTime::Seconds()*1000;}
