// What the physics tells a game about a vehicle, in Unreal's units: centimetres, x forward, y right, z up.
#pragma once

#include "CoreMinimal.h"
#include "Engine/DataAsset.h"
#include "Engine/DeveloperSettings.h"
#include "Chaos/ChaosEngineInterface.h"
#include "ShuntTypes.generated.h"

/** Same order as SH_ASPHALT and so on in shunt.h. Own1 to Own8 are asphalt until you give them values, in the project settings or with SetSurface. */
UENUM(BlueprintType)
enum class EShuntSurface : uint8 { Asphalt, WetAsphalt, Concrete, Gravel, Dirt, Mud, Sand, Grass, Snow, Ice, Metal, Rumble, Own1, Own2, Own3, Own4, Own5, Own6, Own7, Own8 };

/** What a kind of ground does to tires, in SI units. It starts as dry asphalt. */
USTRUCT(BlueprintType)
struct SHUNT_API FShuntSurfaceValues
{
	GENERATED_BODY()

	/** Peak friction relative to dry asphalt. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0")) float Grip = 1;
	/** Sliding friction relative to peak friction. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0")) float Slide = 0.75f;
	/** Rolling resistance added to the tire's own. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0")) float Rolling = 0;
	/** Height [m] and wavelength [m] of small bumps. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0")) float Roughness = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0")) float RoughnessLength = 0.3f;
	/** Standing water [m]. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0")) float WaterDepth = 0;
	/** Soft ground, by Bekker: pressure = (Kc / width + Kphi) sinkage^N, in N/m^(N+1) and N/m^(N+2). Zero stiffness means hard ground. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float Kc = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float Kphi = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float N = 1;
	/** Strength of the soil: cohesion [Pa] and the tangent of its friction angle. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float Cohesion = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float TanPhi = 0;
	/** How far it has to be sheared until it holds fully [m]. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float ShearK = 0.02f;
	/** [kg/m3] */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float Density = 1600;
	/** Of the soft layer, with hard ground below it [m]. Zero: no bottom. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt|Soil", meta = (ClampMin = "0")) float Depth = 0;
};

UENUM(BlueprintType)
enum class EShuntDevice : uint8 { Keyboard, Gamepad, Wheel };

/** How closely a vehicle is simulated. A crash is always simulated in full. */
UENUM(BlueprintType)
enum class EShuntDetail : uint8 { Full, Standard, Traffic };

/** Same order as SH_PANEL_SHELL and so on. */
UENUM(BlueprintType)
enum class EShuntPanel : uint8
{
	Shell, Bonnet, Boot, DoorFrontLeft, DoorFrontRight, DoorRearLeft, DoorRearRight, BumperFront, BumperRear, FenderLeft, FenderRight,
	QuarterLeft, QuarterRight, Roof, Windscreen, RearGlass, GlassFrontLeft, GlassFrontRight, GlassRearLeft, GlassRearRight, HeadlightLeft, HeadlightRight,
	TaillightLeft, TaillightRight, MirrorLeft, MirrorRight, Cabin, Bed
};

/** Same order as SH_MAT_PAINT and so on. */
UENUM(BlueprintType)
enum class EShuntMaterial : uint8 { Paint, Trim, Glass, Chrome, Headlight, Taillight, Grille, Interior, Underbody, Plate, Indicator, Frame, Structure, Engine, Cargo, Suit };

USTRUCT(BlueprintType)
struct SHUNT_API FShuntControls
{
	GENERATED_BODY()

	/** -1 full left to 1 full right, as Unreal's input axes have it. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "-1", ClampMax = "1")) float Steer = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float Throttle = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float Brake = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float Handbrake = 0;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float Clutch = 0;
	/** Automatic shifting: 1 drive, 0 neutral, -1 reverse. Manual shifting: the gear wanted. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") int32 Gear = 1;
	/** How the values above are shaped. A real steering wheel is passed straight through. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") EShuntDevice Device = EShuntDevice::Keyboard;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bIgnition = true;
};

/** Electronic and driving aids, 0 (off) to 1 (full). They work on brakes, throttle and steering, never on the tires. */
USTRUCT(BlueprintType)
struct SHUNT_API FShuntAssists
{
	GENERATED_BODY()

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float ABS = 1;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float TractionControl = 0.5f;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float StabilityControl = 0.5f;
	/** Limits key and stick steering to what the front tires can use. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float Steering = 0.7f;
	/** Steers into a slide for key and stick players. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ClampMin = "0", ClampMax = "1")) float Countersteer = 0.5f;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bAutoGears = true;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bAutoClutch = true;
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt") bool bAutoReverse = true;
};

USTRUCT(BlueprintType)
struct SHUNT_API FShuntWheel
{
	GENERATED_BODY()

	/** In the world. The axle is the local y axis; the rotation includes the spin. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") FTransform Transform;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") FVector Contact = FVector::ZeroVector;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") FVector Normal = FVector::UpVector;
	/** Newtons. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Load = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float SlipRatio = 0;
	/** Radians. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float SlipAngle = 0;
	/** How fast the tread slides over the ground [cm/s] and the power it loses there [W]: drive smoke, skid marks and squeal from these. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float SlideSpeed = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float SlidePower = 0;
	/** Radians per second. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Spin = 0;
	/** Compression from the design height [cm]. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Suspension = 0;
	/** Degrees Celsius. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float TreadTemperature = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float BrakeTemperature = 0;
	/** 0 new to 1 worn out. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Wear = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bOnGround = false;
	/** Without air, so that it runs on its rim. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bFlat = false;
	/** And off its seat on the rim, by cornering on it. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bDebeaded = false;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") EShuntSurface Surface = EShuntSurface::Asphalt;
};

USTRUCT(BlueprintType)
struct SHUNT_API FShuntState
{
	GENERATED_BODY()

	/** Forward speed [cm/s]; negative when reversing. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Speed = 0;
	/** Of the centre of mass, in the world [cm/s]. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") FVector Velocity = FVector::ZeroVector;
	/** Radians per second, in the world, in Unreal's sense of rotation. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") FVector AngularVelocity = FVector::ZeroVector;
	/** As the driver feels it, in the car's axes [cm/s2]. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") FVector Acceleration = FVector::ZeroVector;
	/** Position of the steering wheel, -1 full left to 1 full right. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Steer = 0;
	/** What the driver has to hold at the steering wheel, positive to the right [N m]. Send the opposite to a force feedback wheel. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float SteeringTorque = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float EngineRPM = 0;
	/** N m. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float EngineTorque = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Throttle = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Brake = 0;
	/** Charge pressure as a share of the most there is. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Boost = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float CoolantTemperature = 0;
	/** 1 sound to 0 dead. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float EngineHealth = 1;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") int32 Gear = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bEngineRunning = false;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bABSActive = false;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bTractionControlActive = false;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bStabilityControlActive = false;
	/** At rest and not simulated until something touches or drives it. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") bool bAsleep = false;
	/** Force between the body and whatever it touches [N], and where, for sparks and sound. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float ContactForce = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") FVector ContactPoint = FVector::ZeroVector;
};

USTRUCT(BlueprintType)
struct SHUNT_API FShuntDamage
{
	GENERATED_BODY()

	/** Panels that hang loose, and broken glass and lamps. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") TArray<EShuntPanel> Loose;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") TArray<EShuntPanel> TornOff;
	/** Wheels by number: front left, front right, rear left, rear right, and so on to the rear. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") TArray<int32> FlatTires;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") TArray<int32> LostWheels;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") TArray<int32> BrokenDriveshafts;
	/** Energy taken up by bent and torn metal [J]. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Energy = 0;
	/** Hole in the radiator, 0 to 1, and the share of the coolant that is left. */
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float RadiatorHole = 0;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float Coolant = 1;
	UPROPERTY(BlueprintReadOnly, Category = "Shunt") float EngineHealth = 1;
};

/** A vehicle file (schema/vehicle.schema.json) as an asset. Drag a .json file into the content browser to make one. */
UCLASS(BlueprintType)
class SHUNT_API UShuntVehicleFile : public UDataAsset
{
	GENERATED_BODY()

public:
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (MultiLine = true)) FString Json;

#if WITH_EDITORONLY_DATA
	/** Where it was read from, to read it again. */
	UPROPERTY(VisibleAnywhere, Category = "Shunt") FString SourceFile;
#endif
};

/** Project Settings, Plugins, Shunt. */
UCLASS(Config = Game, DefaultConfig, meta = (DisplayName = "Shunt"))
class SHUNT_API UShuntSettings : public UDeveloperSettings
{
	GENERATED_BODY()

public:
	/** Steps per second of the physics. Its results hardly change above 200; 400 is as good as converged. */
	UPROPERTY(Config, EditAnywhere, Category = "Simulation", meta = (ClampMin = "100", ClampMax = "2000")) float StepRate = 400;
	/** Vehicles further from the camera than this are simulated as "standard", and beyond the second distance as "traffic" [cm]. */
	UPROPERTY(Config, EditAnywhere, Category = "Simulation") float StandardDistance = 6000;
	UPROPERTY(Config, EditAnywhere, Category = "Simulation") float TrafficDistance = 15000;
	/** Unreal's own moving bodies within this distance of a vehicle can be pushed and hit by it [cm]. */
	UPROPERTY(Config, EditAnywhere, Category = "Simulation") float BodyReach = 1500;
	/** What a car drives on where the ground has no surface type and no "Shunt.Gravel" or similar component tag. */
	UPROPERTY(Config, EditAnywhere, Category = "Ground") EShuntSurface DefaultSurface = EShuntSurface::Asphalt;
	/** The surface types of your physical materials (Project Settings, Physics). */
	UPROPERTY(Config, EditAnywhere, Category = "Ground") TMap<TEnumAsByte<EPhysicalSurface>, EShuntSurface> Surfaces;
	/** Values for Own1 to Own8, or others for the built-in kinds of ground. */
	UPROPERTY(Config, EditAnywhere, Category = "Ground") TMap<EShuntSurface, FShuntSurfaceValues> Values;

	virtual FName GetCategoryName() const override { return TEXT("Plugins"); }
};
