#include "FridaySubsystem.h"
#include "HttpModule.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonWriter.h"
#include "Serialization/JsonSerializer.h"
#include "Misc/Base64.h"
#include "Misc/OutputDeviceRedirector.h"
#include "Engine/Engine.h"
#include "Engine/World.h"
#include "Engine/GameViewportClient.h"
#include "UnrealClient.h"
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"
#include "Modules/ModuleManager.h"
#include "HAL/PlatformMisc.h"

IMPLEMENT_MODULE(FDefaultModuleImpl, Friday)

void UFridaySubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
    Super::Initialize(Collection);
    GLog->AddOutputDevice(this);

    Commands.Add(IConsoleManager::Get().RegisterConsoleCommand(TEXT("Friday.Bug"), TEXT("Friday.Bug \"Title\" [\"Details\"] - report a bug with log + screenshot"),
        FConsoleCommandWithArgsDelegate::CreateWeakLambda(this, [this](const TArray<FString>& Args)
        {
            if (Args.Num() < 1) return;
            ReportBug(Args[0], Args.Num() > 1 ? Args[1] : TEXT(""), TEXT("medium"), true);
        })));
    Commands.Add(IConsoleManager::Get().RegisterConsoleCommand(TEXT("Friday.Task"), TEXT("Friday.Task \"Title\" - create a task"),
        FConsoleCommandWithArgsDelegate::CreateWeakLambda(this, [this](const TArray<FString>& Args) { if (Args.Num() > 0) CreateTask(Args[0], TEXT("")); })));
    Commands.Add(IConsoleManager::Get().RegisterConsoleCommand(TEXT("Friday.Build"), TEXT("Friday.Build passed|failed [notes] - report a build result"),
        FConsoleCommandWithArgsDelegate::CreateWeakLambda(this, [this](const TArray<FString>& Args)
        {
            const UFridaySettings* S = GetDefault<UFridaySettings>();
            ReportBuild(S->BuildVersion, FPlatformProperties::IniPlatformName(), Args.Num() > 0 ? Args[0] : TEXT("passed"), Args.Num() > 1 ? Args[1] : TEXT(""));
        })));
}

void UFridaySubsystem::Deinitialize()
{
    if (GLog) GLog->RemoveOutputDevice(this);
    for (IConsoleObject* C : Commands) IConsoleManager::Get().UnregisterConsoleObject(C);
    Commands.Empty();
    Super::Deinitialize();
}

void UFridaySubsystem::Serialize(const TCHAR* V, ELogVerbosity::Type Verbosity, const FName& Category)
{
    if (Verbosity > ELogVerbosity::Log) return; // only Fatal..Log (skip Verbose spam)
    FScopeLock Lock(&LogLock);
    LogLines.Add(FString::Printf(TEXT("[%s] %s: %s"), *FDateTime::Now().ToString(TEXT("%H:%M:%S")), *Category.ToString(), V));
    const int32 Max = GetDefault<UFridaySettings>()->MaxLogLines;
    while (LogLines.Num() > Max) LogLines.RemoveAt(0);
    if (Verbosity == ELogVerbosity::Fatal && GetDefault<UFridaySettings>()->bAutoReportFatalErrors)
    {
        // Fatal errors usually crash before the request completes; use Crash Reporter for those. Left as a hook.
    }
}

FString UFridaySubsystem::RecentLog() const
{
    FScopeLock Lock(&LogLock);
    return FString::Join(LogLines, TEXT("\n"));
}

FString UFridaySubsystem::CaptureScreenshotBase64() const
{
    if (!GEngine || !GEngine->GameViewport || !GEngine->GameViewport->Viewport) return FString();
    FViewport* VP = GEngine->GameViewport->Viewport;
    TArray<FColor> Bitmap;
    if (!VP->ReadPixels(Bitmap) || Bitmap.Num() == 0) return FString();
    const FIntPoint Size = VP->GetSizeXY();
    IImageWrapperModule& Mod = FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
    TSharedPtr<IImageWrapper> Png = Mod.CreateImageWrapper(EImageFormat::PNG);
    for (FColor& C : Bitmap) C.A = 255;
    if (!Png->SetRaw(Bitmap.GetData(), Bitmap.Num() * sizeof(FColor), Size.X, Size.Y, ERGBFormat::BGRA, 8)) return FString();
    const TArray64<uint8>& Data = Png->GetCompressed(100);
    return FBase64::Encode(Data.GetData(), static_cast<uint32>(Data.Num()));
}

void UFridaySubsystem::Post(const FString& Path, const TSharedRef<FJsonObject>& Body)
{
    const UFridaySettings* S = GetDefault<UFridaySettings>();
    FString Json;
    TSharedRef<TJsonWriter<>> Writer = TJsonWriterFactory<>::Create(&Json);
    FJsonSerializer::Serialize(Body, Writer);

    TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
    Req->SetURL(S->Url.TrimEnd().LeftChop(S->Url.EndsWith(TEXT("/")) ? 1 : 0) + Path);
    Req->SetVerb(TEXT("POST"));
    Req->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
    Req->SetHeader(TEXT("Authorization"), TEXT("Bearer ") + S->Token);
    Req->SetContentAsString(Json);
    Req->OnProcessRequestComplete().BindWeakLambda(this, [this](FHttpRequestPtr, FHttpResponsePtr Res, bool bOk)
    {
        const bool bSuccess = bOk && Res.IsValid() && Res->GetResponseCode() == 201;
        const FString Msg = bSuccess ? TEXT("Sent to Friyay") : FString::Printf(TEXT("Friyay request failed (%d)"), Res.IsValid() ? Res->GetResponseCode() : 0);
        UE_LOG(LogTemp, Log, TEXT("[Friyay] %s"), *Msg);
        OnResult.Broadcast(bSuccess, Msg);
    });
    Req->ProcessRequest();
}

void UFridaySubsystem::ReportBug(const FString& Title, const FString& Description, const FString& Severity, bool bIncludeScreenshot)
{
    const UFridaySettings* S = GetDefault<UFridaySettings>();
    if (S->ProjectId.IsEmpty()) { UE_LOG(LogTemp, Warning, TEXT("[Friyay] Set ProjectId in Project Settings > Friyay")); return; }
    TSharedRef<FJsonObject> O = MakeShared<FJsonObject>();
    O->SetStringField(TEXT("title"), Title);
    O->SetStringField(TEXT("description"), Description);
    O->SetStringField(TEXT("severity"), Severity);
    O->SetStringField(TEXT("engine"), FString::Printf(TEXT("Unreal %s"), *FEngineVersion::Current().ToString(EVersionComponent::Patch)));
    O->SetStringField(TEXT("platform"), FPlatformProperties::IniPlatformName());
    O->SetStringField(TEXT("buildVersion"), S->BuildVersion);
    if (const UWorld* W = GetWorld()) O->SetStringField(TEXT("scene"), W->GetMapName());
    O->SetStringField(TEXT("log"), RecentLog());
    if (bIncludeScreenshot) { const FString B64 = CaptureScreenshotBase64(); if (!B64.IsEmpty()) O->SetStringField(TEXT("screenshotBase64"), B64); }
    Post(FString::Printf(TEXT("/api/projects/%s/bug-report"), *S->ProjectId), O);
}

void UFridaySubsystem::CreateTask(const FString& Title, const FString& Description)
{
    const UFridaySettings* S = GetDefault<UFridaySettings>();
    TSharedRef<FJsonObject> O = MakeShared<FJsonObject>();
    O->SetStringField(TEXT("title"), Title);
    O->SetStringField(TEXT("description"), Description);
    Post(FString::Printf(TEXT("/api/projects/%s/issues"), *S->ProjectId), O);
}

void UFridaySubsystem::ReportBuild(const FString& Version, const FString& Platform, const FString& Status, const FString& Notes)
{
    const UFridaySettings* S = GetDefault<UFridaySettings>();
    TSharedRef<FJsonObject> O = MakeShared<FJsonObject>();
    O->SetStringField(TEXT("version"), Version);
    O->SetStringField(TEXT("platform"), Platform);
    O->SetStringField(TEXT("engine"), TEXT("unreal"));
    O->SetStringField(TEXT("status"), Status);
    O->SetStringField(TEXT("notes"), Notes);
    O->SetBoolField(TEXT("createIssue"), Status == TEXT("failed"));
    Post(FString::Printf(TEXT("/api/projects/%s/builds"), *S->ProjectId), O);
}
