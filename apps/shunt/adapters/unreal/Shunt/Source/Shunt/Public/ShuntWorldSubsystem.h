// The physics world behind a level: it copies the level's collision into the core, steps all vehicles once per frame before
// Unreal's own physics, and passes pushes between vehicles and Unreal's moving bodies both ways.
#pragma once

#include "CoreMinimal.h"
#include "Engine/EngineBaseTypes.h"
#include "Subsystems/WorldSubsystem.h"
#include "ShuntTypes.h"
#include "ShuntWorldSubsystem.generated.h"

class ALandscapeProxy;
class ULandscapeHeightfieldCollisionComponent;
class UPrimitiveComponent;
class UShuntVehicleComponent;
class UShuntWorldSubsystem;
struct sh_world;

/** Runs the step in the pre-physics group, after the controllers and pawns that decide what the vehicles do. */
struct FShuntTickFunction : public FTickFunction
{
	UShuntWorldSubsystem* Target = nullptr;

	virtual void ExecuteTick(float DeltaTime, ELevelTick TickType, ENamedThreads::Type CurrentThread, const FGraphEventRef& MyCompletionGraphEvent) override;
	virtual FString DiagnosticMessage() override { return TEXT("ShuntWorldSubsystem"); }
	virtual FName DiagnosticContext(bool bDetailed) override { return FName(TEXT("Shunt")); }
};

UCLASS()
class SHUNT_API UShuntWorldSubsystem : public UWorldSubsystem
{
	GENERATED_BODY()

public:
	virtual void Initialize(FSubsystemCollectionBase& Collection) override;
	virtual void Deinitialize() override;
	virtual void OnWorldBeginPlay(UWorld& InWorld) override;

	/** Everything with collision that blocks vehicles is ground by itself. Call this for what is spawned while the game runs. What is ground already stays as it is. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") void AddGround(UPrimitiveComponent* Component);
	UFUNCTION(BlueprintCallable, Category = "Shunt") void RemoveGround(UPrimitiveComponent* Component);

	/** Wind in cm/s. The usual air is 1.204 kg/m3 at 20 degrees Celsius. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") void SetAir(FVector Wind, float Density = 1.204f, float Temperature = 20.f);

	/** The whole physics state, to go back to it later: for replays and rollback. The same vehicles have to exist. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") TArray<uint8> SaveState() const;
	UFUNCTION(BlueprintCallable, Category = "Shunt") bool RestoreState(const TArray<uint8>& State);

	/** What a kind of ground does to tires. Change some of the values and hand them back. */
	UFUNCTION(BlueprintPure, Category = "Shunt") FShuntSurfaceValues GetSurface(EShuntSurface Surface) const;
	UFUNCTION(BlueprintCallable, Category = "Shunt") bool SetSurface(EShuntSurface Surface, const FShuntSurfaceValues& Values);

	/** Changes whenever ruts change. */
	UFUNCTION(BlueprintPure, Category = "Shunt") int32 GetRutVersion() const { return RutVersion; }
	/** How far the ground lies below where it was made [cm], under or over this point. Heaps are below zero. */
	UFUNCTION(BlueprintPure, Category = "Shunt") float GetRutDepth(FVector Where) const;
	/**
	 * The same for a rectangle of cells, to draw them or to put them in a texture. Cell (I, K) reaches from I / 16 to (I + 1) / 16 metres
	 * along the world's x axis and likewise along y; X and Y name the first, and the row along x comes first.
	 */
	UFUNCTION(BlueprintCallable, Category = "Shunt") void ReadRuts(int32 X, int32 Y, int32 CountX, int32 CountY, TArray<float>& Depths) const;
	UFUNCTION(BlueprintCallable, Category = "Shunt") void ClearRuts();
	static constexpr int32 RutCellsPerMetre = 16;

	/** Milliseconds that the last step took, for all vehicles together. */
	UFUNCTION(BlueprintPure, Category = "Shunt") float GetStepMilliseconds() const { return StepMilliseconds; }

	/** The core's own interface, for what the functions here do not cover: see shunt/shunt.h. */
	sh_world* GetCore() const { return Core; }
	UShuntVehicleComponent* FindVehicle(int32 Id) const;

	void Add(UShuntVehicleComponent* Vehicle);
	void Remove(UShuntVehicleComponent* Vehicle);
	void Step(float DeltaTime);

protected:
	virtual bool DoesSupportWorldType(const EWorldType::Type WorldType) const override;

private:
	/** Triangles of the level on their way into the core. */
	struct FGround
	{
		FVector Origin = FVector::ZeroVector;
		TArray<float> Vertices;
		TArray<int32> Indices;
		TArray<uint8> Surfaces;

		void Triangle(FVector A, FVector B, FVector C, const FVector& Outward, uint8 Surface);
	};
	/** What the core knows a part of the level by. */
	struct FPatch { int32 Mesh = -1; TArray<int32> Heightfields; TSet<TWeakObjectPtr<const UPrimitiveComponent>> Parts; };
	/** One of Unreal's own moving bodies that vehicles can touch. */
	struct FBody { TWeakObjectPtr<UPrimitiveComponent> Component; int32 Id = -1; FVector Centre = FVector::ZeroVector; bool bPushed = false; bool bSeen = false; };

	void LevelAdded(ULevel* Level, UWorld* InWorld);
	void LevelRemoved(ULevel* Level, UWorld* InWorld);
	bool IsGround(const UPrimitiveComponent* Component) const;
	uint8 SurfaceOf(const UPrimitiveComponent* Component) const;
	float FrictionOf(const UPrimitiveComponent* Component) const;
	void Collect(const UPrimitiveComponent* Component, FGround& Ground, FPatch& Patch) const;
	void CollectShapes(class UBodySetup* Setup, const FTransform& ToWorld, uint8 Surface, FGround& Ground) const;
	bool CollectLandscape(const ULandscapeHeightfieldCollisionComponent* Component, FPatch& Patch) const;
	FPatch Send(const FGround& Ground, FPatch Patch) const;
	void Forget(const FPatch& Patch) const;
	void FindBodies();
	void PushBodies();
	void TakeImpulses();

	sh_world* Core = nullptr;
	FShuntTickFunction Tick;
	TMap<TWeakObjectPtr<ULevel>, FPatch> Levels;
	TMap<TWeakObjectPtr<UPrimitiveComponent>, FPatch> Extras;
	TArray<FBody> Bodies;
	UPROPERTY() TArray<TObjectPtr<UShuntVehicleComponent>> Vehicles;
	FDelegateHandle AddedHandle, RemovedHandle;
	float SinceBodies = 1.f, StepMilliseconds = 0.f;
	int32 RutVersion = 0;
};
