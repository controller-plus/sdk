#pragma once
#include "CoreMinimal.h"
#include "Kismet/BlueprintFunctionLibrary.h"
#include "ControllerPlusBlueprintLibrary.generated.h"
USTRUCT(BlueprintType)
struct CONTROLLERPLUSINPUT_API FControllerPlusClockEstimate
{
    GENERATED_BODY()
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    double OffsetMs = 0;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    double JitterMs = 0;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    int32 Samples = 0;
};
USTRUCT(BlueprintType)
struct CONTROLLERPLUSINPUT_API FControllerPlusPlayer
{
    GENERATED_BODY()
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    FString Id;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    FString Name;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    bool bConnected = false;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    bool bReserved = true;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    bool bMotionKnown = false;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    FString Tilt;
    UPROPERTY(BlueprintReadOnly, Category="Controller+")
    bool bReceiving = false;
};
UCLASS()
class CONTROLLERPLUSINPUT_API UControllerPlusBlueprintLibrary : public UBlueprintFunctionLibrary
{
    GENERATED_BODY()
public:
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool ConnectGameHost(const FString& Endpoint, const FString& Room, const FString& TemporaryHostToken);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static void DisconnectGameHost();
    UFUNCTION(BlueprintPure, Category="Controller+")
    static TArray<FString> GetPhonePlayers();
    UFUNCTION(BlueprintPure, Category="Controller+")
    static TArray<FControllerPlusPlayer> GetPhoneRoster();
    UFUNCTION(BlueprintPure, Category="Controller+")
    static bool IsHostConnected();
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool RemovePlayer(const FString& PlayerId);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static TArray<FString> DrainLifecycleEvents();
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static void AssignPlayerIndex(const FString& PlayerId, int32 LocalPlayerIndex);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool SetPrivateViewJson(const FString& PlayerId, const FString& ViewJson);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool PatchSurfaceJson(const FString& PlayerId, const FString& PatchJson);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static TArray<FString> DrainControllerEvents();
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool GetInputClock(const FString& PlayerId, FControllerPlusClockEstimate& Estimate);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool GetLastInputTime(const FString& PlayerId, double& TimeMs);
    UFUNCTION(BlueprintPure, Category="Controller+")
    static double InputNowMs();
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool InstrumentsJson(const FString& PlayerId, const FString& PatchJson);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool PublishStateJson(const FString& PublicStateJson);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static TArray<FString> DrainPlayerEvents();
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool SendFeedbackJson(const FString& PlayerId, const FString& FeedbackJson);
    UFUNCTION(BlueprintCallable, Category="Controller+")
    static bool RegisterFeedbackCatalogJson(const FString& CatalogJson);
};
