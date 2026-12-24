// A car to drive and a place to drive it: put a ShuntProvingGround into an empty level and press Play.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "GameFramework/GameModeBase.h"
#include "GameFramework/Pawn.h"
#include "ShuntSample.generated.h"

class UCameraComponent;
class UShuntVehicleComponent;
class USpringArmComponent;
class UStaticMesh;
class UStaticMeshComponent;

/** W A S D or arrows, space for the handbrake, R to start again, or a gamepad. */
UCLASS()
class SHUNT_API AShuntCar : public APawn
{
	GENERATED_BODY()

public:
	AShuntCar();
	virtual void Tick(float DeltaTime) override;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Shunt") TObjectPtr<UShuntVehicleComponent> Vehicle;
	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Shunt") TObjectPtr<USpringArmComponent> Arm;
	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Shunt") TObjectPtr<UCameraComponent> Camera;

protected:
	virtual void BeginPlay() override;

private:
	FTransform Start;
};

/** Ground, a wall, a ramp, a rough road, a mud pit, crates that Unreal's own physics moves, light and sky. Do not turn it. */
UCLASS()
class SHUNT_API AShuntProvingGround : public AActor
{
	GENERATED_BODY()

public:
	AShuntProvingGround();

	/** Put a car here and hand it to the first player when the game starts. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bGivePlayerACar = true;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") TSubclassOf<AShuntCar> CarClass;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") int32 Crates = 12;

protected:
	virtual void BeginPlay() override;

private:
	/** A block of the given size in centimetres, its centre at Where. */
	UStaticMeshComponent* Block(const TCHAR* Name, FVector Where, FVector Size, FRotator Turn, const TCHAR* Surface, FLinearColor Colour);
	UPROPERTY() TObjectPtr<UStaticMesh> Cube;
	UPROPERTY() TMap<TObjectPtr<UStaticMeshComponent>, FLinearColor> Blocks;
};

/** Spawns a ShuntCar for the player at the player start of any level. */
UCLASS()
class SHUNT_API AShuntGameMode : public AGameModeBase
{
	GENERATED_BODY()

public:
	AShuntGameMode();
};
