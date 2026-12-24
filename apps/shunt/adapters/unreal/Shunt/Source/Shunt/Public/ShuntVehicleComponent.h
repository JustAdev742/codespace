// A vehicle that drives, flexes, crumples and breaks. Add it to a pawn or any other actor and pick a vehicle file.
//
// The component carries its actor along: the actor's root goes where the physics says, so cameras, lights and sounds attached to it
// follow. The component's own origin is on the ground under the middle of the front axle, with x pointing forward.
#pragma once

#include "CoreMinimal.h"
#include "Components/SceneComponent.h"
#include "ShuntTypes.h"
#include "ShuntVehicleComponent.generated.h"

class APlayerController;
class UInstancedStaticMeshComponent;
class UMaterialInterface;
class UProceduralMeshComponent;
class UShuntWorldSubsystem;
class UStaticMeshComponent;
struct sh_fit;
struct sh_mesh;
struct sh_vehicle_type;

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FShuntImpactSignature, float, Force, FVector, Location);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FShuntPanelSignature, EShuntPanel, Panel);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FShuntWheelSignature, int32, Wheel);

UCLASS(ClassGroup = "Shunt", meta = (BlueprintSpawnableComponent, DisplayName = "Shunt Vehicle"))
class SHUNT_API UShuntVehicleComponent : public USceneComponent
{
	GENERATED_BODY()

public:
	UShuntVehicleComponent();

	// ---- what it is

	/** The vehicle. Leave it empty to use one of the vehicles that come with the plugin. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") TObjectPtr<UShuntVehicleFile> VehicleFile;
	/** sedan, hatch, coupe, pickup, buggy, kart, bike, bus, truck, semitrailer or caravan, if there is no vehicle file. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (EditCondition = "VehicleFile == nullptr")) FString BuiltInVehicle = TEXT("hatch");
	/** Read keyboard and gamepad when a player controls the actor. Switch it off to set Controls yourself. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bPlayerInput = true;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") FShuntControls Controls;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") FShuntAssists Assists;
	/** Simulate vehicles far from the camera in less detail: see Project Settings, Plugins, Shunt. Damage and state stay the same. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bDetailByDistance = true;

	// ---- how it looks. Static meshes attached to this component are your own car body: they bend, dent and tear with it. Tag those that
	// are wheels ShuntWheel0 (front left), ShuntWheel1 (front right), ShuntWheel2 and so on; each has to be centred on its axle, which
	// runs along y. A mesh that should follow one part of the car only gets the part's name as a tag, for example DoorFrontLeft.
	// Without any static mesh, the vehicle draws the body that was made from its file.

	/** Colour of the generated body. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Look") FLinearColor Paint = FLinearColor(0.02f, 0.13f, 0.42f);
	/** Materials for the generated body. Those that are not here use a plain one in a fitting colour. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Look") TMap<EShuntMaterial, TObjectPtr<UMaterialInterface>> Materials;

	/** Put a box around the vehicle that characters, line traces and cameras collide with. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bBlocksTraces = true;

	// ---- what happens to it

	/** The body hits something, at most once a frame. Force in newtons. */
	UPROPERTY(BlueprintAssignable, Category = "Shunt") FShuntImpactSignature OnImpact;
	UPROPERTY(BlueprintAssignable, Category = "Shunt") FShuntPanelSignature OnPanelTornOff;
	UPROPERTY(BlueprintAssignable, Category = "Shunt") FShuntWheelSignature OnWheelLost;
	UPROPERTY(BlueprintAssignable, Category = "Shunt") FShuntWheelSignature OnTireFlat;
	/** Force above which OnImpact is called [N]. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") float ImpactThreshold = 5000.f;

	UFUNCTION(BlueprintPure, Category = "Shunt") const FShuntState& GetState() const { return State; }
	UFUNCTION(BlueprintPure, Category = "Shunt") const TArray<FShuntWheel>& GetWheels() const { return Wheels; }
	UFUNCTION(BlueprintCallable, Category = "Shunt") FShuntDamage GetDamage() const;
	UFUNCTION(BlueprintPure, Category = "Shunt") float GetSpeedKmh() const { return State.Speed * 0.036f; }

	/** Puts the vehicle somewhere else, as good as new. Speed along its nose in cm/s. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") void Place(const FTransform& Where, float Speed = 0.f);
	UFUNCTION(BlueprintCallable, Category = "Shunt") void Repair();
	/** A push from the game for this frame, in newtons at a point in the world. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") void AddForce(FVector Force, FVector Location);
	/** Couples a trailer to this vehicle. bBring puts it in line behind; without it the couplings have to be within 35 cm of each other. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") bool Hitch(UShuntVehicleComponent* Trailer, bool bBring = true);
	/** Lets this trailer go, or the one this vehicle pulls. The landing legs come down first unless bAtOnce. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") void Unhitch(bool bAtOnce = false);
	/** Cuts a tire, as a spike strip or a shot does: its air is gone within seconds. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") void CutTire(int32 Wheel);
	/** The vehicle file with every generated value filled in, to copy from and override. */
	UFUNCTION(BlueprintCallable, Category = "Shunt") FString Describe() const;

	/** Number of this vehicle in the core, -1 if there is none. */
	int32 GetId() const { return Id; }

	void BeforeStep(float DeltaTime, const FVector* Eye);
	void AfterStep(float DeltaTime);
	/** Takes the vehicle out of the world. */
	void Leave();

protected:
	virtual void BeginPlay() override;
	virtual void EndPlay(const EEndPlayReason::Type Reason) override;

private:
	/** A mesh that bends with the vehicle, drawn as one procedural mesh with a section per material. */
	struct FSkin
	{
		struct FSection { TArray<int32> Vertices; TArray<int32> Triangles; TArray<int32> Shown; TArray<FVector2D> UVs; };
		sh_fit* Fit = nullptr;
		UProceduralMeshComponent* Mesh = nullptr;
		TArray<FSection> Sections;
		TArray<float> Positions, Normals;
		TArray<int32> Indices;
	};

	FString ReadFile() const;
	void ReadPlayer(const APlayerController& Player);
	void Draw();
	void AddBox();
	void DrawGenerated();
	bool DrawOwn(const TArray<UStaticMeshComponent*>& Meshes);
	void DrawWheel(int32 Wheel);
	void DrawBelts(UStaticMeshComponent* OwnShoe);
	UProceduralMeshComponent* NewMesh(const TCHAR* Name);
	UMaterialInterface* MaterialFor(EShuntMaterial Kind);
	void Cut(FSkin& Skin, const TArray<int32>& SectionOfTriangle, const TArray<FVector2D>& UVs) const;
	void Bend(FSkin& Skin, bool bFirst) const;
	void ReadState();
	void Announce();

	UPROPERTY(Transient) TArray<TObjectPtr<UProceduralMeshComponent>> Meshes;
	UPROPERTY(Transient) TMap<EShuntMaterial, TObjectPtr<UMaterialInterface>> Made;
	/** What to move with each wheel, and with what it turns on (the fork of a motorcycle). */
	UPROPERTY(Transient) TArray<TObjectPtr<USceneComponent>> WheelMeshes;
	UPROPERTY(Transient) TArray<TObjectPtr<USceneComponent>> Mounts;
	UPROPERTY(Transient) TObjectPtr<UShuntWorldSubsystem> World;

	/** A belt of a tracked vehicle, one shoe drawn many times: an own mesh as instances, the generated one as a procedural mesh. */
	struct FBelt { UProceduralMeshComponent* Mesh = nullptr; int32 Shoes = 0; bool bMade = false; };
	UPROPERTY(Transient) TArray<TObjectPtr<UInstancedStaticMeshComponent>> OwnBelts;
	FBelt Belts[2];
	static constexpr int32 MaxShoes = 128;
	void LayBelts();
	void LayShoes(FBelt& Belt, const TArray<FTransform>& Places);

	TArray<FSkin> Skins;
	sh_vehicle_type* Type = nullptr;
	int32 Id = -1;
	uint32 Shape = 0;
	FTransform Start;
	FShuntState State;
	TArray<FShuntWheel> Wheels;
	uint32 FlatTires = 0, LostWheels = 0, TornPanels = 0;
};
