#pragma once
#include "CoreMinimal.h"
#include "IInputDeviceModule.h"
class FControllerPlusInputDevice;
class CONTROLLERPLUSINPUT_API FControllerPlusInputModule : public IInputDeviceModule
{
public:
    virtual void StartupModule() override;
    virtual void ShutdownModule() override;
    virtual TSharedPtr<IInputDevice> CreateInputDevice(const TSharedRef<FGenericApplicationMessageHandler>& Handler) override;
    TSharedPtr<FControllerPlusInputDevice> GetDevice() const { return Device; }
    static FControllerPlusInputModule& Get();
private:
    TSharedPtr<FControllerPlusInputDevice> Device;
};
