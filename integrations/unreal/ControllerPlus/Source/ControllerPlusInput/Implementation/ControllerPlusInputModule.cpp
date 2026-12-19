#include "ControllerPlusInputModule.h"
#include "ControllerPlusInputDevice.h"
#include "Features/IModularFeatures.h"
#include "Modules/ModuleManager.h"
IMPLEMENT_MODULE(FControllerPlusInputModule, ControllerPlusInput)
FControllerPlusInputModule& FControllerPlusInputModule::Get(){return FModuleManager::LoadModuleChecked<FControllerPlusInputModule>(TEXT("ControllerPlusInput"));}
void FControllerPlusInputModule::StartupModule(){IModularFeatures::Get().RegisterModularFeature(IInputDeviceModule::GetModularFeatureName(),this);}
void FControllerPlusInputModule::ShutdownModule(){if(Device.IsValid()){Device->Close();Device.Reset();}IModularFeatures::Get().UnregisterModularFeature(IInputDeviceModule::GetModularFeatureName(),this);}
TSharedPtr<IInputDevice> FControllerPlusInputModule::CreateInputDevice(const TSharedRef<FGenericApplicationMessageHandler>& Handler){Device=MakeShared<FControllerPlusInputDevice>(Handler);return Device;}
