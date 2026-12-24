#include "ShuntVehicleComponent.h"
#include "ShuntAxes.h"
#include "ShuntWorldSubsystem.h"

#include "Components/BoxComponent.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "InputCoreTypes.h"
#include "Interfaces/IPluginManager.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "ProceduralMeshComponent.h"
#include "StaticMeshResources.h"

DEFINE_LOG_CATEGORY_STATIC(LogShuntVehicle, Log, All);

namespace
{
	/** Colours of the generated body's materials, in the order of EShuntMaterial. */
	const FLinearColor Colours[] = {
		FLinearColor(0.02f, 0.13f, 0.42f), FLinearColor(0.02f, 0.02f, 0.02f), FLinearColor(0.03f, 0.05f, 0.06f), FLinearColor(0.60f, 0.60f, 0.62f),
		FLinearColor(0.85f, 0.88f, 0.90f), FLinearColor(0.40f, 0.01f, 0.01f), FLinearColor(0.02f, 0.02f, 0.02f), FLinearColor(0.05f, 0.05f, 0.05f),
		FLinearColor(0.03f, 0.03f, 0.03f), FLinearColor(0.80f, 0.80f, 0.75f), FLinearColor(0.80f, 0.30f, 0.02f), FLinearColor(0.08f, 0.08f, 0.09f),
		FLinearColor(0.12f, 0.12f, 0.13f), FLinearColor(0.15f, 0.15f, 0.16f), FLinearColor(0.35f, 0.24f, 0.12f), FLinearColor(0.10f, 0.12f, 0.20f) };

	FVector From3(const float* V) { return FVector(V[0], V[1], V[2]); }
}

UShuntVehicleComponent::UShuntVehicleComponent()
{
	PrimaryComponentTick.bCanEverTick = false;      // the subsystem steps all vehicles together
}

// ---- life ---------------------------------------------------------------------------------------------------------------

FString UShuntVehicleComponent::ReadFile() const
{
	if (VehicleFile)
	{
		return VehicleFile->Json;
	}
	FString Json;
	if (const TSharedPtr<IPlugin> Plugin = IPluginManager::Get().FindPlugin(TEXT("Shunt")))
	{
		const FString Path = FPaths::Combine(Plugin->GetBaseDir(), TEXT("Vehicles"), BuiltInVehicle + TEXT(".json"));
		if (!FFileHelper::LoadFileToString(Json, *Path))
		{
			UE_LOG(LogShuntVehicle, Error, TEXT("%s: cannot read %s"), *GetPathName(), *Path);
		}
	}
	return Json;
}

void UShuntVehicleComponent::BeginPlay()
{
	Super::BeginPlay();
	World = GetWorld()->GetSubsystem<UShuntWorldSubsystem>();
	if (!World || !World->GetCore())
	{
		return;
	}
	const FTCHARToUTF8 Json(*ReadFile());
	TArray<char> Errors;
	Errors.SetNumZeroed(4096);
	Type = sh_vehicle_type_create(World->GetCore(), Json.Get(), size_t(Json.Length()), Errors.GetData(), size_t(Errors.Num()));
	if (!Type)
	{
		UE_LOG(LogShuntVehicle, Error, TEXT("%s: the vehicle file cannot be used:\n%s"), *GetPathName(), UTF8_TO_TCHAR(Errors.GetData()));
		return;
	}
	Start = FTransform(GetComponentQuat(), GetComponentLocation());
	double P[3];
	float Q[4];
	ShuntAxes::Point(Start.GetLocation(), P);
	ShuntAxes::Rotation(Start.GetRotation(), Q);
	Id = sh_vehicle_create(World->GetCore(), Type, P, Q);
	if (Id < 0)
	{
		UE_LOG(LogShuntVehicle, Error, TEXT("%s: too many vehicles"), *GetPathName());
		return;
	}
	World->Add(this);
	ReadState();
	Draw();
}

void UShuntVehicleComponent::EndPlay(const EEndPlayReason::Type Reason)
{
	Leave();
	Super::EndPlay(Reason);
}

void UShuntVehicleComponent::Leave()
{
	if (World && World->GetCore())
	{
		sh_world* Core = World->GetCore();
		for (const FSkin& Skin : Skins)
		{
			sh_fit_destroy(Core, Skin.Fit);
		}
		if (Id >= 0)
		{
			sh_vehicle_destroy(Core, Id);
			World->Remove(this);
		}
		if (Type)
		{
			sh_vehicle_type_destroy(Core, Type);
		}
	}
	Skins.Reset();
	Belts[0] = Belts[1] = FBelt();
	OwnBelts.Reset();
	Type = nullptr;
	Id = -1;
	World = nullptr;
}

// ---- driving --------------------------------------------------------------------------------------------------------------

void UShuntVehicleComponent::ReadPlayer(const APlayerController& Player)
{
	const auto Key = [&](const FKey& A, const FKey& B) { return Player.IsInputKeyDown(A) || Player.IsInputKeyDown(B) ? 1.f : 0.f; };
	const float Steer = Key(EKeys::D, EKeys::Right) - Key(EKeys::A, EKeys::Left), Throttle = Key(EKeys::W, EKeys::Up), Brake = Key(EKeys::S, EKeys::Down), Handbrake = Key(EKeys::SpaceBar, EKeys::SpaceBar);
	const auto Pedal = [&](const FKey& Axis) { return FMath::Clamp(Player.GetInputAnalogKeyState(Axis), 0.f, 1.f); };
	float Stick = Player.GetInputAnalogKeyState(EKeys::Gamepad_LeftX);
	Stick = FMath::Abs(Stick) < 0.08f ? 0.f : (Stick - 0.08f * FMath::Sign(Stick)) / 0.92f;
	const float PadThrottle = Pedal(EKeys::Gamepad_RightTriggerAxis), PadBrake = Pedal(EKeys::Gamepad_LeftTriggerAxis), PadHandbrake = Player.IsInputKeyDown(EKeys::Gamepad_FaceButton_Bottom) ? 1.f : 0.f;
	// Whatever was touched last is in charge, and holds on when it is let go.
	if (Steer != 0 || Throttle > 0 || Brake > 0 || Handbrake > 0)
	{
		Controls.Device = EShuntDevice::Keyboard;
	}
	else if (FMath::Abs(Stick) > 0.05f || PadThrottle > 0.05f || PadBrake > 0.05f || PadHandbrake > 0)
	{
		Controls.Device = EShuntDevice::Gamepad;
	}
	const bool bPad = Controls.Device == EShuntDevice::Gamepad;
	Controls.Steer = bPad ? Stick : Steer;
	Controls.Throttle = bPad ? PadThrottle : Throttle;
	Controls.Brake = bPad ? PadBrake : Brake;
	Controls.Handbrake = bPad ? PadHandbrake : Handbrake;
}

void UShuntVehicleComponent::BeforeStep(float DeltaTime, const FVector* Eye)
{
	if (bPlayerInput)
	{
		const APawn* Pawn = Cast<APawn>(GetOwner());
		if (const APlayerController* Player = Pawn ? Cast<APlayerController>(Pawn->GetController()) : nullptr)
		{
			ReadPlayer(*Player);
		}
	}
	sh_world* Core = World->GetCore();
	sh_controls C = {};
	C.steer = -Controls.Steer;      // the core steers left with +1
	C.throttle = Controls.Throttle;
	C.brake = Controls.Brake;
	C.handbrake = Controls.Handbrake;
	C.clutch = Controls.Clutch;
	C.gear = Controls.Gear;
	C.device = int(Controls.Device);
	C.ignition = Controls.bIgnition;
	sh_vehicle_set_controls(Core, Id, &C);
	sh_assists A = {};
	A.abs = Assists.ABS;
	A.traction = Assists.TractionControl;
	A.stability = Assists.StabilityControl;
	A.steering = Assists.Steering;
	A.countersteer = Assists.Countersteer;
	A.auto_gears = Assists.bAutoGears;
	A.auto_clutch = Assists.bAutoClutch;
	A.auto_reverse = Assists.bAutoReverse;
	sh_vehicle_set_assists(Core, Id, &A);
	int Level = SH_DETAIL_FULL;
	if (bDetailByDistance && Eye)
	{
		const UShuntSettings* Settings = GetDefault<UShuntSettings>();
		const double Distance = FVector::Dist(*Eye, GetComponentLocation());
		Level = Distance > Settings->TrafficDistance ? SH_DETAIL_TRAFFIC : Distance > Settings->StandardDistance ? SH_DETAIL_STANDARD : SH_DETAIL_FULL;
	}
	sh_vehicle_set_detail(Core, Id, Level);
}

void UShuntVehicleComponent::Place(const FTransform& Where, float Speed)
{
	if (Id < 0)
	{
		return;
	}
	double P[3];
	float Q[4], V[3];
	ShuntAxes::Point(Where.GetLocation(), P);
	ShuntAxes::Rotation(Where.GetRotation(), Q);
	ShuntAxes::Vector(Where.GetRotation().GetForwardVector() * Speed, V);
	sh_vehicle_place(World->GetCore(), Id, P, Q, V);
	FlatTires = LostWheels = TornPanels = 0;
	ReadState();
	for (FSkin& Skin : Skins)
	{
		Bend(Skin, false);
	}
}

void UShuntVehicleComponent::Repair()
{
	Place(FTransform(GetComponentQuat(), GetComponentLocation()), State.Speed);
}

void UShuntVehicleComponent::AddForce(FVector Force, FVector Location)
{
	if (Id >= 0)
	{
		float F[3];
		double P[3];
		ShuntAxes::Vector(Force, F, 1.0);
		ShuntAxes::Point(Location, P);
		sh_vehicle_add_force(World->GetCore(), Id, F, P);
	}
}

bool UShuntVehicleComponent::Hitch(UShuntVehicleComponent* Trailer, bool bBring)
{
	return Id >= 0 && Trailer && Trailer->Id >= 0 && sh_vehicle_hitch(World->GetCore(), Id, Trailer->Id, bBring ? 1 : 0) == 1;
}

void UShuntVehicleComponent::Unhitch(bool bAtOnce)
{
	if (Id >= 0)
	{
		sh_vehicle_unhitch(World->GetCore(), Id, bAtOnce ? 1 : 0);
	}
}

void UShuntVehicleComponent::CutTire(int32 Wheel)
{
	if (Id >= 0)
	{
		sh_vehicle_cut_tire(World->GetCore(), Id, Wheel);
	}
}

FString UShuntVehicleComponent::Describe() const
{
	if (!World || !World->GetCore())
	{
		return FString();
	}
	const FTCHARToUTF8 Json(*ReadFile());
	const size_t Length = sh_vehicle_describe(World->GetCore(), Json.Get(), size_t(Json.Length()), nullptr, 0, nullptr, 0);
	TArray<char> Text;
	Text.SetNumZeroed(int32(Length) + 1);
	sh_vehicle_describe(World->GetCore(), Json.Get(), size_t(Json.Length()), Text.GetData(), size_t(Text.Num()), nullptr, 0);
	return FString(UTF8_TO_TCHAR(Text.GetData()));
}

// ---- what comes back --------------------------------------------------------------------------------------------------------

void UShuntVehicleComponent::ReadState()
{
	sh_vehicle_state S;
	sh_vehicle_get_state(World->GetCore(), Id, &S);
	Shape = S.shape;
	State.Speed = S.speed * 100.f;
	State.Velocity = ShuntAxes::Vector(S.velocity);
	State.AngularVelocity = ShuntAxes::Spin(S.angular_velocity);
	State.Acceleration = ShuntAxes::Vector(S.acceleration);
	State.Steer = -S.steer;
	State.SteeringTorque = -S.steering_torque;
	State.EngineRPM = S.engine_speed * 9.5493f;
	State.EngineTorque = S.engine_torque;
	State.Throttle = S.throttle;
	State.Brake = S.brake;
	State.Boost = S.boost;
	State.CoolantTemperature = S.coolant_temp;
	State.EngineHealth = S.engine_health;
	State.Gear = S.gear;
	State.bEngineRunning = S.engine_running != 0;
	State.bABSActive = S.abs_active != 0;
	State.bTractionControlActive = S.traction_active != 0;
	State.bStabilityControlActive = S.stability_active != 0;
	State.bAsleep = S.asleep != 0;
	State.ContactForce = S.contact_force;
	const FTransform Pose = ShuntAxes::Pose(S.pose);
	State.ContactPoint = Pose.GetLocation() + ShuntAxes::Vector(S.contact_point);
	Wheels.SetNum(S.wheels);
	for (int32 Index = 0; Index < S.wheels; ++Index)
	{
		const sh_wheel_state& From = S.wheel[Index];
		FShuntWheel& To = Wheels[Index];
		To.Transform = ShuntAxes::Pose(From.pose);
		To.Contact = Pose.GetLocation() + ShuntAxes::Vector(From.contact);
		To.Normal = ShuntAxes::Vector(From.normal, 1.0);
		To.Load = From.load;
		To.SlipRatio = From.slip_ratio;
		To.SlipAngle = -From.slip_angle;
		To.SlideSpeed = From.slide_speed * 100.f;
		To.SlidePower = From.slide_power;
		To.Spin = From.spin;
		To.Suspension = From.suspension * 100.f;
		To.TreadTemperature = From.tread_temp;
		To.BrakeTemperature = From.brake_temp;
		To.Wear = From.wear;
		To.bOnGround = From.on_ground != 0;
		To.bFlat = From.flat != 0;
		To.bDebeaded = From.flat == 2;
		To.Surface = EShuntSurface(FMath::Clamp(From.surface, 0, int(EShuntSurface::Own8)));
	}
	// The whole actor moves so that this component ends up at the vehicle's pose.
	if (USceneComponent* Root = GetOwner() ? GetOwner()->GetRootComponent() : nullptr)
	{
		const FTransform Mine = this == Root ? FTransform::Identity : GetComponentTransform().GetRelativeTransform(Root->GetComponentTransform());
		const FTransform Where = FTransform(Mine.GetRotation(), Mine.GetLocation()).Inverse() * Pose;
		GetOwner()->SetActorLocationAndRotation(Where.GetLocation(), Where.GetRotation(), false, nullptr, ETeleportType::TeleportPhysics);
	}
	for (int32 Index = 0; Index < WheelMeshes.Num() && Index < Wheels.Num(); ++Index)
	{
		if (WheelMeshes[Index])
		{
			WheelMeshes[Index]->SetWorldLocationAndRotation(Wheels[Index].Transform.GetLocation(), Wheels[Index].Transform.GetRotation());
		}
		if (Mounts.IsValidIndex(Index) && Mounts[Index])
		{
			Mounts[Index]->SetWorldLocationAndRotation(Wheels[Index].Transform.GetLocation(), ShuntAxes::Rotation(S.wheel[Index].mount));
		}
	}
	LayBelts();
	if (S.moving_parts)
	{
		Shape = ~0u;      // pose the body again next frame
	}
}

void UShuntVehicleComponent::AfterStep(float DeltaTime)
{
	const uint32 Was = Shape;
	ReadState();
	// A tire may lose its air long after what cut it, and without any change to the body.
	const uint32 FlatBefore = FlatTires;
	FlatTires = 0;
	for (int32 Index = 0; Index < Wheels.Num(); ++Index)
	{
		FlatTires |= Wheels[Index].bFlat ? 1u << Index : 0u;
	}
	for (int32 Index = 0; Index < 32; ++Index)
	{
		if ((FlatTires & ~FlatBefore) >> Index & 1)
		{
			OnTireFlat.Broadcast(Index);
		}
	}
	if (Shape != Was || Shape == ~0u)
	{
		for (FSkin& Skin : Skins)
		{
			Bend(Skin, false);
		}
		Announce();
	}
	if (State.ContactForce > ImpactThreshold)
	{
		OnImpact.Broadcast(State.ContactForce, State.ContactPoint);
	}
}

// Tells the game what has come off since the last time.
void UShuntVehicleComponent::Announce()
{
	sh_damage D;
	sh_vehicle_get_damage(World->GetCore(), Id, &D);
	const uint32 Lost = D.wheels & ~LostWheels;
	uint32 Torn = 0;
	for (int32 Panel = 0; Panel < SH_PANEL_COUNT; ++Panel)
	{
		Torn |= D.panel[Panel] == 2 ? 1u << Panel : 0u;
	}
	const uint32 New = Torn & ~TornPanels;
	LostWheels = D.wheels;
	TornPanels = Torn;
	for (int32 Bit = 0; Bit < 32; ++Bit)
	{
		if (Lost >> Bit & 1)
		{
			OnWheelLost.Broadcast(Bit);
		}
		if (New >> Bit & 1)
		{
			OnPanelTornOff.Broadcast(EShuntPanel(Bit));
		}
	}
}

FShuntDamage UShuntVehicleComponent::GetDamage() const
{
	FShuntDamage Out;
	if (Id < 0)
	{
		return Out;
	}
	sh_damage D;
	sh_vehicle_get_damage(World->GetCore(), Id, &D);
	for (int32 Panel = 0; Panel < SH_PANEL_COUNT; ++Panel)
	{
		if (D.panel[Panel] == 1)
		{
			Out.Loose.Add(EShuntPanel(Panel));
		}
		else if (D.panel[Panel] == 2)
		{
			Out.TornOff.Add(EShuntPanel(Panel));
		}
	}
	for (int32 Wheel = 0; Wheel < Wheels.Num(); ++Wheel)
	{
		if (Wheels[Wheel].bFlat)
		{
			Out.FlatTires.Add(Wheel);
		}
		if (D.wheels >> Wheel & 1)
		{
			Out.LostWheels.Add(Wheel);
		}
		if (D.shafts >> Wheel & 1)
		{
			Out.BrokenDriveshafts.Add(Wheel);
		}
	}
	Out.Energy = D.energy;
	Out.RadiatorHole = D.radiator;
	Out.Coolant = D.coolant;
	Out.EngineHealth = D.engine;
	return Out;
}

// ---- meshes -------------------------------------------------------------------------------------------------------------------

UProceduralMeshComponent* UShuntVehicleComponent::NewMesh(const TCHAR* Name)
{
	UProceduralMeshComponent* Mesh = NewObject<UProceduralMeshComponent>(GetOwner(), MakeUniqueObjectName(GetOwner(), UProceduralMeshComponent::StaticClass(), Name));
	Mesh->SetupAttachment(this);
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	Mesh->SetCastShadow(true);
	Mesh->RegisterComponent();
	Meshes.Add(Mesh);
	return Mesh;
}

UMaterialInterface* UShuntVehicleComponent::MaterialFor(EShuntMaterial Kind)
{
	if (const TObjectPtr<UMaterialInterface>* Given = Materials.Find(Kind))
	{
		if (*Given)
		{
			return *Given;
		}
	}
	if (const TObjectPtr<UMaterialInterface>* Old = Made.Find(Kind))
	{
		return *Old;
	}
	UMaterialInterface* Plain = LoadObject<UMaterialInterface>(nullptr, TEXT("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial"));
	UMaterialInstanceDynamic* Material = UMaterialInstanceDynamic::Create(Plain, this);
	Material->SetVectorParameterValue(TEXT("Color"), Kind == EShuntMaterial::Paint ? Paint : Colours[int32(Kind)]);
	Made.Add(Kind, Material);
	return Material;
}

void UShuntVehicleComponent::Draw()
{
	TArray<USceneComponent*> Children;
	GetChildrenComponents(true, Children);
	TArray<UStaticMeshComponent*> Body;
	UStaticMeshComponent* OwnShoe = nullptr;
	WheelMeshes.SetNum(Wheels.Num());
	Mounts.SetNum(Wheels.Num());
	for (USceneComponent* Child : Children)
	{
		UStaticMeshComponent* Mesh = Cast<UStaticMeshComponent>(Child);
		if (!Mesh)
		{
			continue;
		}
		// What is drawn must not be ground, nor be hit by Unreal's bodies: the core does that.
		Mesh->SetMobility(EComponentMobility::Movable);
		Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		int32 Wheel = INDEX_NONE;
		for (int32 Index = 0; Index < Wheels.Num(); ++Index)
		{
			Wheel = Mesh->ComponentHasTag(FName(*FString::Printf(TEXT("ShuntWheel%d"), Index))) ? Index : Wheel;
		}
		if (Wheel != INDEX_NONE)
		{
			WheelMeshes[Wheel] = Mesh;
		}
		else if (Mesh->ComponentHasTag(TEXT("ShuntShoe")))
		{
			OwnShoe = Mesh;
		}
		else if (Mesh->GetStaticMesh())
		{
			Body.Add(Mesh);
		}
	}
	if (bBlocksTraces)
	{
		AddBox();
	}
	if (Body.Num() == 0 || !DrawOwn(Body))
	{
		DrawGenerated();
	}
	for (int32 Wheel = 0; Wheel < Wheels.Num(); ++Wheel)
	{
		if (!WheelMeshes[Wheel])
		{
			DrawWheel(Wheel);
		}
	}
	DrawBelts(OwnShoe);
	ReadState();
}

// A box around the car for everything in Unreal that has to notice it: characters, cameras, line traces, weapons. Unreal's own moving
// bodies pass through it, because the core pushes those.
void UShuntVehicleComponent::AddBox()
{
	sh_vehicle_info Info;
	sh_vehicle_type_info(Type, &Info);
	const FVector Low = ShuntAxes::Vector(Info.bounds_min), High = ShuntAxes::Vector(Info.bounds_max);
	UBoxComponent* Box = NewObject<UBoxComponent>(GetOwner(), MakeUniqueObjectName(GetOwner(), UBoxComponent::StaticClass(), TEXT("ShuntBox")));
	Box->SetupAttachment(this);
	Box->SetRelativeLocation((Low + High) * 0.5);
	Box->SetBoxExtent((High - Low).GetAbs() * 0.5);
	Box->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	Box->SetCollisionObjectType(ECC_Vehicle);
	Box->SetCollisionResponseToAllChannels(ECR_Block);
	Box->SetCollisionResponseToChannel(ECC_PhysicsBody, ECR_Ignore);
	Box->SetCollisionResponseToChannel(ECC_Destructible, ECR_Ignore);
	Box->RegisterComponent();
}

// Gives every section its own vertices, as a procedural mesh wants them.
void UShuntVehicleComponent::Cut(FSkin& Skin, const TArray<int32>& SectionOfTriangle, const TArray<FVector2D>& UVs) const
{
	TArray<TMap<int32, int32>> Known;
	Known.SetNum(Skin.Sections.Num());
	for (int32 Triangle = 0; Triangle < SectionOfTriangle.Num(); ++Triangle)
	{
		const int32 Which = SectionOfTriangle[Triangle];
		FSkin::FSection& Section = Skin.Sections[Which];
		Section.Triangles.Add(Triangle);
		for (int32 Corner = 0; Corner < 3; ++Corner)
		{
			const int32 Vertex = Skin.Indices[3 * Triangle + Corner];
			int32* Place = Known[Which].Find(Vertex);
			if (!Place)
			{
				Place = &Known[Which].Add(Vertex, Section.Vertices.Num());
				Section.Vertices.Add(Vertex);
				Section.UVs.Add(UVs.IsValidIndex(Vertex) ? UVs[Vertex] : FVector2D::ZeroVector);
			}
			Section.Shown.Add(*Place);
		}
	}
}

// Asks the core for the present shape. When the metal has torn, the triangles across the tear are left out.
void UShuntVehicleComponent::Bend(FSkin& Skin, bool bFirst) const
{
	const bool bTorn = sh_vehicle_deform(World->GetCore(), Id, Skin.Fit, -1.f, Skin.Positions.GetData(), Skin.Normals.GetData(), Skin.Indices.GetData()) == 1;
	TArray<FVector> Vertices, Normals;
	for (int32 Index = 0; Index < Skin.Sections.Num(); ++Index)
	{
		const FSkin::FSection& Section = Skin.Sections[Index];
		Vertices.SetNumUninitialized(Section.Vertices.Num());
		Normals.SetNumUninitialized(Section.Vertices.Num());
		for (int32 Vertex = 0; Vertex < Section.Vertices.Num(); ++Vertex)
		{
			Vertices[Vertex] = From3(&Skin.Positions[3 * Section.Vertices[Vertex]]);
			Normals[Vertex] = From3(&Skin.Normals[3 * Section.Vertices[Vertex]]);
		}
		if (!bFirst && !bTorn)
		{
			Skin.Mesh->UpdateMeshSection(Index, Vertices, Normals, Section.UVs, TArray<FColor>(), TArray<FProcMeshTangent>());
			continue;
		}
		TArray<int32> Shown;
		Shown.Reserve(Section.Shown.Num());
		for (int32 Triangle = 0; Triangle < Section.Triangles.Num(); ++Triangle)
		{
			const int32* Now = &Skin.Indices[3 * Section.Triangles[Triangle]];
			if (Now[0] != Now[1])
			{
				Shown.Append(&Section.Shown[3 * Triangle], 3);
			}
		}
		Skin.Mesh->CreateMeshSection(Index, Vertices, Shown, Normals, Section.UVs, TArray<FColor>(), TArray<FProcMeshTangent>(), false);
	}
}

void UShuntVehicleComponent::DrawGenerated()
{
	sh_mesh From;
	sh_vehicle_type_body_mesh(Type, &From);
	FSkin Skin;
	Skin.Fit = sh_fit_body(World->GetCore(), Type, SH_AXES_UNREAL);
	Skin.Mesh = NewMesh(TEXT("ShuntBody"));
	Skin.Positions.SetNumUninitialized(3 * From.vertex_count);
	Skin.Normals.SetNumUninitialized(3 * From.vertex_count);
	Skin.Indices.SetNumUninitialized(From.index_count);
	FMemory::Memcpy(Skin.Indices.GetData(), From.indices, sizeof(int32) * size_t(From.index_count));
	TArray<int32> SectionOfTriangle, SectionOfMaterial;
	SectionOfTriangle.SetNumZeroed(From.index_count / 3);
	SectionOfMaterial.Init(INDEX_NONE, int32(UE_ARRAY_COUNT(Colours)));
	for (int32 Part = 0; Part < From.part_count; ++Part)
	{
		const sh_mesh_part& P = From.parts[Part];
		int32& Section = SectionOfMaterial[P.material];
		if (Section == INDEX_NONE)
		{
			Section = Skin.Sections.AddDefaulted();
			Skin.Mesh->SetMaterial(Section, MaterialFor(EShuntMaterial(P.material)));
		}
		for (int32 Triangle = P.first_index / 3; Triangle < (P.first_index + P.index_count) / 3; ++Triangle)
		{
			SectionOfTriangle[Triangle] = Section;
		}
	}
	TArray<FVector2D> UVs;
	for (int32 Vertex = 0; Vertex < From.vertex_count; ++Vertex)
	{
		UVs.Add(FVector2D(From.uvs[2 * Vertex], From.uvs[2 * Vertex + 1]));
	}
	Cut(Skin, SectionOfTriangle, UVs);
	Bend(Skin, true);
	Skins.Add(MoveTemp(Skin));
}

bool UShuntVehicleComponent::DrawOwn(const TArray<UStaticMeshComponent*>& Body)
{
	const UEnum* PanelNames = StaticEnum<EShuntPanel>();
	for (UStaticMeshComponent* Component : Body)
	{
		const UStaticMesh* Source = Component->GetStaticMesh();
		const FStaticMeshRenderData* Data = Source->GetRenderData();
		if (!Data || Data->LODResources.Num() == 0 || !Data->LODResources[0].VertexBuffers.PositionVertexBuffer.GetVertexData() || Data->LODResources[0].IndexBuffer.GetNumIndices() == 0)
		{
			UE_LOG(LogShuntVehicle, Error, TEXT("%s: the vertices of %s cannot be read. Switch on \"Allow CPU Access\" in the static mesh. The generated body is drawn instead."), *GetPathName(), *Source->GetName());
			return false;
		}
	}
	for (UStaticMeshComponent* Component : Body)
	{
		const FStaticMeshLODResources& Mesh = Component->GetStaticMesh()->GetRenderData()->LODResources[0];
		const FStaticMeshVertexBuffer& Attributes = Mesh.VertexBuffers.StaticMeshVertexBuffer;
		const FTransform ToVehicle = Component->GetComponentTransform().GetRelativeTransform(GetComponentTransform());
		const int32 VertexCount = int32(Mesh.VertexBuffers.PositionVertexBuffer.GetNumVertices());
		FSkin Skin;
		Skin.Positions.SetNumUninitialized(3 * VertexCount);
		Skin.Normals.SetNumUninitialized(3 * VertexCount);
		TArray<FVector2D> UVs;
		for (int32 Vertex = 0; Vertex < VertexCount; ++Vertex)
		{
			const FVector P = ToVehicle.TransformPosition(FVector(Mesh.VertexBuffers.PositionVertexBuffer.VertexPosition(Vertex)));
			Skin.Positions[3 * Vertex] = float(P.X);
			Skin.Positions[3 * Vertex + 1] = float(P.Y);
			Skin.Positions[3 * Vertex + 2] = float(P.Z);
			UVs.Add(Attributes.GetNumTexCoords() > 0 ? FVector2D(Attributes.GetVertexUV(Vertex, 0)) : FVector2D::ZeroVector);
		}
		TArray<int32> SectionOfTriangle;
		Skin.Mesh = NewMesh(TEXT("ShuntOwnBody"));
		const bool bMirrored = ToVehicle.GetDeterminant() < 0;
		for (int32 Section = 0; Section < Mesh.Sections.Num(); ++Section)
		{
			const FStaticMeshSection& From = Mesh.Sections[Section];
			Skin.Sections.AddDefaulted();
			Skin.Mesh->SetMaterial(Section, Component->GetMaterial(From.MaterialIndex));
			for (uint32 Triangle = 0; Triangle < From.NumTriangles; ++Triangle)
			{
				const uint32 First = From.FirstIndex + 3 * Triangle;
				Skin.Indices.Add(int32(Mesh.IndexBuffer.GetIndex(First)));
				Skin.Indices.Add(int32(Mesh.IndexBuffer.GetIndex(First + (bMirrored ? 2 : 1))));
				Skin.Indices.Add(int32(Mesh.IndexBuffer.GetIndex(First + (bMirrored ? 1 : 2))));
				SectionOfTriangle.Add(Section);
			}
		}
		TArray<int32> Panels;
		for (const FName& Tag : Component->ComponentTags)
		{
			const int64 Panel = PanelNames->GetValueByNameString(Tag.ToString());
			if (Panel >= 0 && Panel < SH_PANEL_COUNT)
			{
				Panels.Init(int32(Panel), VertexCount);
			}
		}
		Skin.Fit = sh_fit_mesh(World->GetCore(), Type, SH_AXES_UNREAL, Skin.Positions.GetData(), VertexCount, Skin.Indices.GetData(), Skin.Indices.Num() / 3, Panels.Num() > 0 ? Panels.GetData() : nullptr);
		Cut(Skin, SectionOfTriangle, UVs);
		Bend(Skin, true);
		Component->SetVisibility(false);
		Skins.Add(MoveTemp(Skin));
	}
	return true;
}

// The belts of a tracked vehicle: the shoe that was attached, or a generated one, many times along the way around the wheels.
void UShuntVehicleComponent::DrawBelts(UStaticMeshComponent* OwnShoe)
{
	sh_mesh From;
	sh_vehicle_type_shoe_mesh(Type, &From);
	if (From.index_count == 0)
	{
		return;
	}
	for (int32 Side = 0; Side < 2; ++Side)
	{
		Belts[Side].Shoes = FMath::Min(sh_vehicle_get_shoes(World->GetCore(), Id, Side, -1.f, nullptr, 0), int32(MaxShoes));
		if (!OwnShoe || !OwnShoe->GetStaticMesh())
		{
			Belts[Side].Mesh = NewMesh(TEXT("ShuntTrack"));
			continue;
		}
		UInstancedStaticMeshComponent* Belt = NewObject<UInstancedStaticMeshComponent>(GetOwner());
		Belt->SetupAttachment(this);
		Belt->SetMobility(EComponentMobility::Movable);
		Belt->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Belt->SetStaticMesh(OwnShoe->GetStaticMesh());
		for (int32 Slot = 0; Slot < OwnShoe->GetNumMaterials(); ++Slot)
		{
			Belt->SetMaterial(Slot, OwnShoe->GetMaterial(Slot));
		}
		Belt->RegisterComponent();
		OwnBelts.Add(Belt);
	}
	if (OwnShoe)
	{
		OwnShoe->SetVisibility(false);
	}
}

void UShuntVehicleComponent::LayBelts()
{
	for (int32 Side = 0; Side < 2; ++Side)
	{
		FBelt& Belt = Belts[Side];
		if (Belt.Shoes == 0)
		{
			continue;
		}
		sh_shoe Shoes[MaxShoes];
		const int32 Count = sh_vehicle_get_shoes(World->GetCore(), Id, Side, -1.f, Shoes, Belt.Shoes);
		TArray<FTransform> Places;
		for (int32 Shoe = 0; Shoe < Count; ++Shoe)
		{
			Places.Add(FTransform(ShuntAxes::Rotation(Shoes[Shoe].rotation), ShuntAxes::Vector(Shoes[Shoe].position)));
		}
		if (OwnBelts.IsValidIndex(Side) && OwnBelts[Side])
		{
			UInstancedStaticMeshComponent* Own = OwnBelts[Side];
			if (Own->GetInstanceCount() == Count)
			{
				Own->BatchUpdateInstancesTransforms(0, Places, false, true, true);
			}
			else
			{
				Own->ClearInstances();
				Own->AddInstances(Places, false, false, false);
			}
		}
		else if (Belt.Mesh)
		{
			Belt.Mesh->SetVisibility(Count > 0);
			LayShoes(Belt, Places);
		}
		if (Count == 0)
		{
			Belt.Shoes = 0;      // it has come off
		}
	}
}

// The generated shoe at all its places, a mesh section for each of its materials.
void UShuntVehicleComponent::LayShoes(FBelt& Belt, const TArray<FTransform>& Places)
{
	if (Places.Num() == 0)
	{
		return;
	}
	sh_mesh From;
	sh_vehicle_type_shoe_mesh(Type, &From);
	for (int32 Section = 0; Section < From.part_count; ++Section)
	{
		const sh_mesh_part& P = From.parts[Section];
		TArray<FVector> Vertices, Normals;
		TArray<FVector2D> UVs;
		TArray<int32> Indices;
		Vertices.Reserve(P.vertex_count * Places.Num());
		Normals.Reserve(P.vertex_count * Places.Num());
		for (const FTransform& Place : Places)
		{
			const int32 First = Vertices.Num();
			for (int32 Vertex = P.first_vertex; Vertex < P.first_vertex + P.vertex_count; ++Vertex)
			{
				Vertices.Add(Place.TransformPosition(ShuntAxes::Vector(From.positions + 3 * Vertex)));
				Normals.Add(Place.TransformVectorNoScale(ShuntAxes::Vector(From.normals + 3 * Vertex, 1.0)));
				if (!Belt.bMade)
				{
					UVs.Add(FVector2D(From.uvs[2 * Vertex], From.uvs[2 * Vertex + 1]));
				}
			}
			for (int32 Index = P.first_index; !Belt.bMade && Index < P.first_index + P.index_count; ++Index)
			{
				Indices.Add(From.indices[Index] - P.first_vertex + First);
			}
		}
		if (Belt.bMade)
		{
			Belt.Mesh->UpdateMeshSection(Section, Vertices, Normals, UVs, TArray<FColor>(), TArray<FProcMeshTangent>());      // no UVs: they stay
			continue;
		}
		Belt.Mesh->CreateMeshSection(Section, Vertices, Indices, Normals, UVs, TArray<FColor>(), TArray<FProcMeshTangent>(), false);
		Belt.Mesh->SetMaterial(Section, MaterialFor(EShuntMaterial(P.material)));
	}
	Belt.bMade = true;
}

// A generated wheel: tire and rim turn with the wheel; the fork or arm of a motorcycle only follows what the wheel turns on.
void UShuntVehicleComponent::DrawWheel(int32 Wheel)
{
	sh_mesh From;
	sh_vehicle_type_wheel_mesh(Type, Wheel, &From);
	sh_vehicle_info Info;
	sh_vehicle_type_info(Type, &Info);
	// The outside of the mesh faces left. A wheel on the right is turned round.
	const bool bRight = Info.wheel_position[Wheel][1] < 0;
	for (const bool bMount : { false, true })
	{
		TArray<int32> Parts;
		for (int32 Part = 0; Part < From.part_count; ++Part)
		{
			const bool bCarries = FCStringAnsi::Strcmp(From.parts[Part].name, "fork") == 0 || FCStringAnsi::Strcmp(From.parts[Part].name, "arm") == 0;
			if (bCarries == bMount)
			{
				Parts.Add(Part);
			}
		}
		if (Parts.Num() == 0)
		{
			continue;
		}
		USceneComponent* Turns = NewObject<USceneComponent>(GetOwner());
		Turns->SetupAttachment(this);
		Turns->RegisterComponent();
		UProceduralMeshComponent* Mesh = NewMesh(bMount ? TEXT("ShuntFork") : TEXT("ShuntWheel"));
		Mesh->AttachToComponent(Turns, FAttachmentTransformRules::SnapToTargetNotIncludingScale);
		if (bRight && !bMount)
		{
			Mesh->SetRelativeRotation(FRotator(0, 0, 180));
		}
		(bMount ? Mounts : WheelMeshes)[Wheel] = Turns;
		for (int32 Section = 0; Section < Parts.Num(); ++Section)
		{
			const sh_mesh_part& P = From.parts[Parts[Section]];
			TArray<FVector> Vertices, Normals;
			TArray<FVector2D> UVs;
			TArray<int32> Indices;
			for (int32 Vertex = P.first_vertex; Vertex < P.first_vertex + P.vertex_count; ++Vertex)
			{
				Vertices.Add(ShuntAxes::Vector(From.positions + 3 * Vertex));
				Normals.Add(ShuntAxes::Vector(From.normals + 3 * Vertex, 1.0));
				UVs.Add(FVector2D(From.uvs[2 * Vertex], From.uvs[2 * Vertex + 1]));
			}
			for (int32 Index = P.first_index; Index < P.first_index + P.index_count; ++Index)
			{
				Indices.Add(From.indices[Index] - P.first_vertex);
			}
			Mesh->CreateMeshSection(Section, Vertices, Indices, Normals, UVs, TArray<FColor>(), TArray<FProcMeshTangent>(), false);
			Mesh->SetMaterial(Section, MaterialFor(EShuntMaterial(P.material)));
		}
	}
}
