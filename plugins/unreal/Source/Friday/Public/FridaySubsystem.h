#pragma once

#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "Engine/DeveloperSettings.h"
#include "HAL/IConsoleManager.h"
#include "FridaySubsystem.generated.h"

/** Project Settings > Plugins > Friyay. Keep Token out of source control (use Config/DefaultEngine.ini overrides / env). */
UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "Friyay"))
class FRIDAY_API UFridaySettings : public UDeveloperSettings
{
    GENERATED_BODY()
public:
    UPROPERTY(Config, EditAnywhere, Category = "Friyay") FString Url = TEXT("http://localhost:3023");
    UPROPERTY(Config, EditAnywhere, Category = "Friyay") FString Token;
    UPROPERTY(Config, EditAnywhere, Category = "Friyay") FString ProjectId;
    UPROPERTY(Config, EditAnywhere, Category = "Friyay") FString BuildVersion = TEXT("0.1.0");
    UPROPERTY(Config, EditAnywhere, Category = "Friyay") int32 MaxLogLines = 300;
    UPROPERTY(Config, EditAnywhere, Category = "Friyay") bool bAutoReportFatalErrors = false;
};

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FFridayResult, bool, bSuccess, const FString&, Message);

/**
 * Collects the log and talks to Friyay. Use from Blueprints (Get Game Instance Subsystem -> Friyay Subsystem)
 * or the console: `Friday.Bug "Title" "details"`, `Friday.Task "Title"`, `Friday.Build passed`.
 */
UCLASS()
class FRIDAY_API UFridaySubsystem : public UGameInstanceSubsystem, public FOutputDevice
{
    GENERATED_BODY()
public:
    virtual void Initialize(FSubsystemCollectionBase& Collection) override;
    virtual void Deinitialize() override;
    virtual void Serialize(const TCHAR* V, ELogVerbosity::Type Verbosity, const FName& Category) override;

    /** Sends a bug with the recent log, level name, platform and (optionally) a screenshot. Severity: low|medium|high|critical. */
    UFUNCTION(BlueprintCallable, Category = "Friyay") void ReportBug(const FString& Title, const FString& Description, const FString& Severity, bool bIncludeScreenshot);
    UFUNCTION(BlueprintCallable, Category = "Friyay") void CreateTask(const FString& Title, const FString& Description);
    /** Status: building|passed|failed|released */
    UFUNCTION(BlueprintCallable, Category = "Friyay") void ReportBuild(const FString& Version, const FString& Platform, const FString& Status, const FString& Notes);

    UPROPERTY(BlueprintAssignable, Category = "Friyay") FFridayResult OnResult;

private:
    void Post(const FString& Path, const TSharedRef<class FJsonObject>& Body);
    FString RecentLog() const;
    FString CaptureScreenshotBase64() const;

    TArray<FString> LogLines;
    mutable FCriticalSection LogLock;
    TArray<IConsoleObject*> Commands;
};
