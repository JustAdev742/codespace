#include "ShuntSample.h"
#include "ShuntSoftGround.h"
#include "ShuntVehicleComponent.h"

#include "Camera/CameraComponent.h"
#include "Components/DirectionalLightComponent.h"
#include "Components/SkyAtmosphereComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/SpringArmComponent.h"
#include "InputCoreTypes.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "UObject/ConstructorHelpers.h"

// ---- the car ---------------------------------------------------------------------------------------------------------------

AShuntCar::AShuntCar()
{
	PrimaryActorTick.bCanEverTick = true;
	Vehicle = CreateDefaultSubobject<UShuntVehicleComponent>(TEXT("Vehicle"));
	RootComponent = Vehicle;
	Arm = CreateDefaultSubobject<USpringArmComponent>(TEXT("Arm"));
	Arm->SetupAttachment(Vehicle);
	Arm->SetRelativeLocation(FVector(-130, 0, 110));
	Arm->SetRelativeRotation(FRotator(-10, 0, 0));
	Arm->TargetArmLength = 620;
	Arm->bEnableCameraLag = true;
	Arm->CameraLagSpeed = 14;
	Arm->bEnableCameraRotationLag = true;
	Arm->CameraRotationLagSpeed = 5;
	Arm->bInheritRoll = false;
	Arm->bInheritPitch = false;
	Arm->ProbeChannel = ECC_WorldStatic;
	Camera = CreateDefaultSubobject<UCameraComponent>(TEXT("Camera"));
	Camera->SetupAttachment(Arm);
}

void AShuntCar::BeginPlay()
{
	Super::BeginPlay();
	Start = GetActorTransform();
}

void AShuntCar::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	if (const APlayerController* Player = Cast<APlayerController>(GetController()))
	{
		if (Player->WasInputKeyJustPressed(EKeys::R) || Player->WasInputKeyJustPressed(EKeys::Gamepad_FaceButton_Top))
		{
			Vehicle->Place(Start);
		}
	}
}

AShuntGameMode::AShuntGameMode()
{
	DefaultPawnClass = AShuntCar::StaticClass();
}

// ---- the place ---------------------------------------------------------------------------------------------------------------

AShuntProvingGround::AShuntProvingGround()
{
	static ConstructorHelpers::FObjectFinder<UStaticMesh> Found(TEXT("/Engine/BasicShapes/Cube.Cube"));
	Cube = Found.Object;
	CarClass = AShuntCar::StaticClass();
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	RootComponent->SetMobility(EComponentMobility::Static);
	const FLinearColor Grey(0.18f, 0.18f, 0.19f), Orange(0.55f, 0.16f, 0.04f), Pale(0.45f, 0.45f, 0.42f);
	// The car looks along x. The blocks of ground leave a gap for the mud pit.
	Block(TEXT("Ground"), FVector(0, -15000, -50), FVector(60000, 26000, 100), FRotator::ZeroRotator, TEXT("Shunt.Asphalt"), Grey);
	Block(TEXT("GroundBeyond"), FVector(0, 17000, -50), FVector(60000, 26000, 100), FRotator::ZeroRotator, TEXT("Shunt.Asphalt"), Grey);
	Block(TEXT("GroundBehind"), FVector(-14000, 1000, -50), FVector(32000, 6000, 100), FRotator::ZeroRotator, TEXT("Shunt.Asphalt"), Grey);
	Block(TEXT("GroundAhead"), FVector(17000, 1000, -50), FVector(26000, 6000, 100), FRotator::ZeroRotator, TEXT("Shunt.Asphalt"), Grey);
	Block(TEXT("CrashWall"), FVector(9000, -4500, 120), FVector(200, 1500, 240), FRotator::ZeroRotator, TEXT("Shunt.Concrete"), Orange);
	Block(TEXT("Ramp"), FVector(6000, -7500, 40), FVector(1400, 500, 60), FRotator(9, 0, 0), TEXT("Shunt.Metal"), Orange);
	for (int32 Row = 0; Row < 24; ++Row)
	{
		const double Side = Row % 2 ? 90 : -90;
		Block(*FString::Printf(TEXT("Bump%d"), Row), FVector(1500 + 180 * Row, -10500 + Side, 0), FVector(60, 170, 14), FRotator::ZeroRotator, TEXT("Shunt.Concrete"), Pale);
	}
	UDirectionalLightComponent* Sun = CreateDefaultSubobject<UDirectionalLightComponent>(TEXT("Sun"));
	Sun->SetupAttachment(RootComponent);
	Sun->SetRelativeRotation(FRotator(-38, 35, 0));
	Sun->SetIntensity(8.f);
	Sun->bAtmosphereSunLight = true;
	Sun->SetMobility(EComponentMobility::Movable);
	CreateDefaultSubobject<USkyAtmosphereComponent>(TEXT("Sky"))->SetupAttachment(RootComponent);
	USkyLightComponent* Skylight = CreateDefaultSubobject<USkyLightComponent>(TEXT("Skylight"));
	Skylight->SetupAttachment(RootComponent);
	Skylight->SetMobility(EComponentMobility::Movable);
	Skylight->bRealTimeCapture = true;
}

UStaticMeshComponent* AShuntProvingGround::Block(const TCHAR* Name, FVector Where, FVector Size, FRotator Turn, const TCHAR* Surface, FLinearColor Colour)
{
	UStaticMeshComponent* Component = CreateDefaultSubobject<UStaticMeshComponent>(Name);
	Component->SetupAttachment(RootComponent);
	Component->SetStaticMesh(Cube);
	Component->SetRelativeLocationAndRotation(Where, Turn);
	Component->SetRelativeScale3D(Size / 100.0);      // the cube is one metre wide
	Component->SetMobility(EComponentMobility::Static);
	Component->SetCollisionProfileName(TEXT("BlockAll"));
	Component->ComponentTags.Add(FName(Surface));
	Blocks.Add(Component, Colour);
	return Component;
}

void AShuntProvingGround::BeginPlay()
{
	Super::BeginPlay();
	for (const TPair<TObjectPtr<UStaticMeshComponent>, FLinearColor>& Pair : Blocks)
	{
		if (UMaterialInstanceDynamic* Material = Pair.Key->CreateDynamicMaterialInstance(0))
		{
			Material->SetVectorParameterValue(TEXT("Color"), Pair.Value);
		}
	}
	// The mud, which keeps the ruts that wheels leave in it.
	const FTransform Middle(GetActorTransform().TransformPosition(FVector(3000, 1000, 0)));
	AShuntSoftGround* Pit = GetWorld()->SpawnActorDeferred<AShuntSoftGround>(AShuntSoftGround::StaticClass(), Middle);
	Pit->Size = FVector2D(2000, 6000);
	Pit->FinishSpawning(Middle);
	// A pile of crates. These belong to Unreal's physics: the car pushes them, and they push back.
	for (int32 Index = 0; Index < Crates; ++Index)
	{
		const FVector Where(4500 + 130 * (Index / 6), -330 + 130 * (Index % 6), 60);
		AStaticMeshActor* Crate = GetWorld()->SpawnActor<AStaticMeshActor>(GetActorTransform().TransformPosition(Where), GetActorRotation());
		UStaticMeshComponent* Mesh = Crate->GetStaticMeshComponent();
		Mesh->SetMobility(EComponentMobility::Movable);
		Mesh->SetStaticMesh(Cube);
		Mesh->SetCollisionProfileName(TEXT("PhysicsActor"));
		Mesh->SetSimulatePhysics(true);
		Mesh->SetMassOverrideInKg(NAME_None, 60.f, true);
	}
	if (bGivePlayerACar && CarClass)
	{
		FActorSpawnParameters Parameters;
		Parameters.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
		AShuntCar* Car = GetWorld()->SpawnActor<AShuntCar>(CarClass, GetActorTransform().TransformPosition(FVector(-3000, -4500, 0)), GetActorRotation(), Parameters);
		if (APlayerController* Player = GetWorld()->GetFirstPlayerController())
		{
			Player->Possess(Car);
		}
	}
}
