#include "ShuntWorldSubsystem.h"
#include "ShuntAxes.h"
#include "ShuntVehicleComponent.h"

#include "Async/ParallelFor.h"
#include "Camera/PlayerCameraManager.h"
#include "Chaos/TriangleMeshImplicitObject.h"
#include "Components/InstancedStaticMeshComponent.h"
#include "Components/PrimitiveComponent.h"
#include "Engine/Engine.h"
#include "Engine/Level.h"
#include "Engine/OverlapResult.h"
#include "Engine/World.h"
#include "GameFramework/Actor.h"
#include "GameFramework/PlayerController.h"
#include "HAL/PlatformTime.h"
#include "LandscapeHeightfieldCollisionComponent.h"
#include "LandscapeProxy.h"
#include "PhysicalMaterials/PhysicalMaterial.h"
#include "PhysicsEngine/BodySetup.h"

DEFINE_LOG_CATEGORY_STATIC(LogShunt, Log, All);

namespace
{
	// The core asks for memory and threads here; it never allocates while it steps.
	void* Allocate(size_t Size, size_t Align, void*) { return FMemory::Malloc(Size, uint32(Align)); }
	void Release(void* Pointer, void*) { FMemory::Free(Pointer); }
	void RunJobs(void (*Job)(void* Context, int Index), void* Context, int Count, void*)
	{
		ParallelFor(Count, [Job, Context](int32 Index) { Job(Context, Index); }, Count < 2 ? EParallelForFlags::ForceSingleThread : EParallelForFlags::Unbalanced);
	}

	const TCHAR* SurfaceNames[] = { TEXT("Asphalt"), TEXT("WetAsphalt"), TEXT("Concrete"), TEXT("Gravel"), TEXT("Dirt"), TEXT("Mud"), TEXT("Sand"), TEXT("Grass"), TEXT("Snow"), TEXT("Ice"), TEXT("Metal"), TEXT("Rumble"),
		TEXT("Own1"), TEXT("Own2"), TEXT("Own3"), TEXT("Own4"), TEXT("Own5"), TEXT("Own6"), TEXT("Own7"), TEXT("Own8") };
}

void FShuntTickFunction::ExecuteTick(float DeltaTime, ELevelTick TickType, ENamedThreads::Type CurrentThread, const FGraphEventRef& MyCompletionGraphEvent)
{
	if (Target && TickType != LEVELTICK_ViewportsOnly)
	{
		Target->Step(DeltaTime);
	}
}

// ---- life ---------------------------------------------------------------------------------------------------------------

bool UShuntWorldSubsystem::DoesSupportWorldType(const EWorldType::Type WorldType) const
{
	return WorldType == EWorldType::Game || WorldType == EWorldType::PIE;
}

void UShuntWorldSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
	Super::Initialize(Collection);
	sh_world_desc Desc = {};
	Desc.allocator = { Allocate, Release, nullptr };
	Desc.jobs = { RunJobs, nullptr };
	Desc.step_hz = GetDefault<UShuntSettings>()->StepRate;
	Desc.max_vehicles = 256;
	Core = sh_world_create(&Desc);
	for (const TPair<EShuntSurface, FShuntSurfaceValues>& Pair : GetDefault<UShuntSettings>()->Values)
	{
		SetSurface(Pair.Key, Pair.Value);
	}
	AddedHandle = FWorldDelegates::LevelAddedToWorld.AddUObject(this, &UShuntWorldSubsystem::LevelAdded);
	RemovedHandle = FWorldDelegates::PreLevelRemovedFromWorld.AddUObject(this, &UShuntWorldSubsystem::LevelRemoved);
}

void UShuntWorldSubsystem::OnWorldBeginPlay(UWorld& InWorld)
{
	Super::OnWorldBeginPlay(InWorld);
	sh_world_set_gravity(Core, 0, 0, float(InWorld.GetGravityZ() * ShuntAxes::ToMetres));
	for (ULevel* Level : InWorld.GetLevels())
	{
		LevelAdded(Level, &InWorld);
	}
	Tick.Target = this;
	Tick.bCanEverTick = true;
	Tick.TickGroup = TG_PrePhysics;
	Tick.EndTickGroup = TG_PrePhysics;
	Tick.RegisterTickFunction(InWorld.PersistentLevel);
}

void UShuntWorldSubsystem::Deinitialize()
{
	Tick.UnRegisterTickFunction();
	Tick.Target = nullptr;
	FWorldDelegates::LevelAddedToWorld.Remove(AddedHandle);
	FWorldDelegates::PreLevelRemovedFromWorld.Remove(RemovedHandle);
	for (UShuntVehicleComponent* Vehicle : TArray<TObjectPtr<UShuntVehicleComponent>>(Vehicles))
	{
		if (Vehicle)
		{
			Vehicle->Leave();
		}
	}
	sh_world_destroy(Core);
	Core = nullptr;
	Super::Deinitialize();
}

void UShuntWorldSubsystem::Add(UShuntVehicleComponent* Vehicle)
{
	Vehicles.AddUnique(Vehicle);
	// The actor decides what the vehicle does, so it goes first. One that ticks after Unreal's physics would hold the step back until then.
	AActor* Owner = Vehicle->GetOwner();
	if (Owner && Owner->PrimaryActorTick.TickGroup == TG_PrePhysics)
	{
		Tick.AddPrerequisite(Owner, Owner->PrimaryActorTick);
	}
	SinceBodies = 1.f;
}

void UShuntWorldSubsystem::Remove(UShuntVehicleComponent* Vehicle)
{
	Vehicles.Remove(Vehicle);
	if (AActor* Owner = Vehicle->GetOwner())
	{
		Tick.RemovePrerequisite(Owner, Owner->PrimaryActorTick);
	}
}

UShuntVehicleComponent* UShuntWorldSubsystem::FindVehicle(int32 Id) const
{
	for (UShuntVehicleComponent* Vehicle : Vehicles)
	{
		if (Vehicle && Vehicle->GetId() == Id)
		{
			return Vehicle;
		}
	}
	return nullptr;
}

// ---- one frame ----------------------------------------------------------------------------------------------------------

void UShuntWorldSubsystem::Step(float DeltaTime)
{
	const double Start = FPlatformTime::Seconds();
	FVector Eye = FVector::ZeroVector;
	bool bHasEye = false;
	if (const APlayerController* Player = GetWorld()->GetFirstPlayerController())
	{
		if (Player->PlayerCameraManager)
		{
			Eye = Player->PlayerCameraManager->GetCameraLocation();
			bHasEye = true;
		}
	}
	for (UShuntVehicleComponent* Vehicle : Vehicles)
	{
		Vehicle->BeforeStep(DeltaTime, bHasEye ? &Eye : nullptr);
	}
	SinceBodies += DeltaTime;
	if (SinceBodies > 0.1f)
	{
		SinceBodies = 0.f;
		FindBodies();
	}
	PushBodies();
	const uint64 Before = sh_world_steps(Core);
	sh_world_step(Core, DeltaTime);
	if (sh_world_get_ruts(Core, Before, nullptr, nullptr, 1) > 0)
	{
		++RutVersion;
	}
	TakeImpulses();
	StepMilliseconds = float((FPlatformTime::Seconds() - Start) * 1000.0);
	// A game may take a vehicle away while it hears about its crash.
	for (UShuntVehicleComponent* Vehicle : TArray<TObjectPtr<UShuntVehicleComponent>>(Vehicles))
	{
		Vehicle->AfterStep(DeltaTime);
	}
}

void UShuntWorldSubsystem::SetAir(FVector Wind, float Density, float Temperature)
{
	float W[3];
	ShuntAxes::Vector(Wind, W);
	sh_world_set_air(Core, W[0], W[1], W[2], Density, Temperature);
}

TArray<uint8> UShuntWorldSubsystem::SaveState() const
{
	TArray<uint8> State;
	State.SetNumUninitialized(int32(sh_world_snapshot_size(Core)));
	sh_world_save(Core, State.GetData());
	return State;
}

bool UShuntWorldSubsystem::RestoreState(const TArray<uint8>& State)
{
	++RutVersion;
	return sh_world_restore(Core, State.GetData(), size_t(State.Num())) == 1;
}

// ---- what the ground is made of, and what wheels leave in it -------------------------------------------------------------------

FShuntSurfaceValues UShuntWorldSubsystem::GetSurface(EShuntSurface Surface) const
{
	sh_surface From = {};
	sh_world_get_surface(Core, int(Surface), &From);
	FShuntSurfaceValues To;
	To.Grip = From.grip;
	To.Slide = From.slide;
	To.Rolling = From.rolling;
	To.Roughness = From.roughness;
	To.RoughnessLength = From.roughness_length;
	To.WaterDepth = From.water_depth;
	To.Kc = From.kc;
	To.Kphi = From.kphi;
	To.N = From.n;
	To.Cohesion = From.cohesion;
	To.TanPhi = From.tan_phi;
	To.ShearK = From.shear_k;
	To.Density = From.density;
	To.Depth = From.depth;
	return To;
}

bool UShuntWorldSubsystem::SetSurface(EShuntSurface Surface, const FShuntSurfaceValues& Values)
{
	sh_surface To = {};
	To.grip = Values.Grip;
	To.slide = Values.Slide;
	To.rolling = Values.Rolling;
	To.roughness = Values.Roughness;
	To.roughness_length = Values.RoughnessLength;
	To.water_depth = Values.WaterDepth;
	To.kc = Values.Kc;
	To.kphi = Values.Kphi;
	To.n = Values.N;
	To.cohesion = Values.Cohesion;
	To.tan_phi = Values.TanPhi;
	To.shear_k = Values.ShearK;
	To.density = Values.Density;
	To.depth = Values.Depth;
	if (sh_world_set_surface(Core, int(Surface), &To) == 1)
	{
		return true;
	}
	UE_LOG(LogShunt, Error, TEXT("These values for %s cannot be used."), SurfaceNames[int32(Surface)]);
	return false;
}

float UShuntWorldSubsystem::GetRutDepth(FVector Where) const
{
	double P[3];
	ShuntAxes::Point(Where, P);
	return sh_world_rut_depth(Core, P[0], P[1]) * 100.f;
}

void UShuntWorldSubsystem::ReadRuts(int32 X, int32 Y, int32 CountX, int32 CountY, TArray<float>& Depths) const
{
	if (CountX < 1 || CountY < 1)
	{
		Depths.Reset();
		return;
	}
	// The core's y points the other way: its rows come in reverse.
	TArray<float> Rows;
	Rows.SetNumUninitialized(CountX * CountY);
	Depths.SetNumUninitialized(CountX * CountY);
	sh_world_read_ruts(Core, X, -Y - CountY, CountX, CountY, Rows.GetData());
	for (int32 Row = 0; Row < CountY; ++Row)
	{
		for (int32 Column = 0; Column < CountX; ++Column)
		{
			Depths[Row * CountX + Column] = Rows[(CountY - 1 - Row) * CountX + Column] * 100.f;
		}
	}
}

void UShuntWorldSubsystem::ClearRuts()
{
	++RutVersion;
	sh_world_clear_ruts(Core);
}

// ---- Unreal's moving bodies -----------------------------------------------------------------------------------------------

// Looks for bodies near the vehicles ten times a second. Boxes, spheres and cylinders stand in for their shapes.
void UShuntWorldSubsystem::FindBodies()
{
	for (FBody& Body : Bodies)
	{
		Body.bSeen = false;
	}
	FCollisionObjectQueryParams Types;
	Types.AddObjectTypesToQuery(ECC_PhysicsBody);
	Types.AddObjectTypesToQuery(ECC_WorldDynamic);
	Types.AddObjectTypesToQuery(ECC_Destructible);
	Types.AddObjectTypesToQuery(ECC_Vehicle);
	Types.AddObjectTypesToQuery(ECC_Pawn);
	const float Reach = GetDefault<UShuntSettings>()->BodyReach;
	TArray<FOverlapResult> Found;
	for (UShuntVehicleComponent* Vehicle : Vehicles)
	{
		Found.Reset();
		FCollisionQueryParams Params(FName(TEXT("ShuntBodies")), false, Vehicle->GetOwner());
		GetWorld()->OverlapMultiByObjectType(Found, Vehicle->GetComponentLocation(), FQuat::Identity, Types, FCollisionShape::MakeSphere(Reach), Params);
		for (const FOverlapResult& Overlap : Found)
		{
			UPrimitiveComponent* Component = Overlap.GetComponent();
			if (!Component || !Component->GetOwner() || Component->GetOwner()->FindComponentByClass<UShuntVehicleComponent>() || !Component->IsCollisionEnabled() || Component->GetCollisionResponseToChannel(ECC_Vehicle) != ECR_Block || IsGround(Component))
			{
				continue;
			}
			if (FBody* Known = Bodies.FindByPredicate([Component](const FBody& Body) { return Body.Component == Component; }))
			{
				Known->bSeen = true;
				continue;
			}
			// The box around the component in its own axes.
			const FBoxSphereBounds Local = Component->CalcBounds(FTransform::Identity);
			const FVector Half = Local.BoxExtent * Component->GetComponentScale().GetAbs() * ShuntAxes::ToMetres;
			UBodySetup* Setup = Component->GetBodySetup();
			sh_body_desc Desc = {};
			Desc.shape = SH_BOX;
			Desc.half[0] = float(Half.X);
			Desc.half[1] = float(Half.Y);
			Desc.half[2] = float(Half.Z);
			if (Setup && Setup->AggGeom.GetElementCount() == 1)
			{
				if (Setup->AggGeom.SphereElems.Num() == 1)
				{
					Desc.shape = SH_SPHERE;
				}
				else if (Setup->AggGeom.SphylElems.Num() == 1)
				{
					Desc.shape = SH_CYLINDER;
					Desc.half[1] = Desc.half[2];
				}
			}
			const bool bPushed = Component->IsSimulatingPhysics();
			Desc.mass = bPushed ? Component->GetMass() : 0.f;
			Desc.friction = FrictionOf(Component);
			Desc.surface = SurfaceOf(Component);
			FBody Body;
			Body.Component = Component;
			Body.Centre = Local.Origin;
			Body.bPushed = bPushed;
			Body.bSeen = true;
			Body.Id = sh_world_add_body(Core, &Desc);
			if (Body.Id >= 0)
			{
				Bodies.Add(Body);
			}
		}
	}
	for (int32 Index = Bodies.Num() - 1; Index >= 0; --Index)
	{
		if (!Bodies[Index].bSeen || !Bodies[Index].Component.IsValid())
		{
			sh_world_remove_body(Core, Bodies[Index].Id);
			Bodies.RemoveAtSwap(Index);
		}
	}
}

void UShuntWorldSubsystem::PushBodies()
{
	for (const FBody& Body : Bodies)
	{
		const UPrimitiveComponent* Component = Body.Component.Get();
		if (!Component)
		{
			continue;
		}
		const FTransform& ToWorld = Component->GetComponentTransform();
		const FVector Centre = ToWorld.TransformPosition(Body.Centre);
		const FVector Omega = Body.bPushed ? Component->GetPhysicsAngularVelocityInRadians() : FVector::ZeroVector;
		FVector Velocity = Component->GetComponentVelocity();
		if (Body.bPushed)
		{
			Velocity = Component->GetPhysicsLinearVelocity() + FVector::CrossProduct(Omega, Centre - Component->GetCenterOfMass());
		}
		double P[3];
		float Q[4], V[3], W[3];
		ShuntAxes::Point(Centre, P);
		ShuntAxes::Rotation(ToWorld.GetRotation(), Q);
		ShuntAxes::Vector(Velocity, V);
		ShuntAxes::Spin(Omega, W);
		sh_world_set_body(Core, Body.Id, P, Q, V, W);
	}
}

void UShuntWorldSubsystem::TakeImpulses()
{
	for (const FBody& Body : Bodies)
	{
		float J[3], L[3];
		sh_world_take_body_impulse(Core, Body.Id, J, L);
		UPrimitiveComponent* Component = Body.Component.Get();
		if (!Body.bPushed || !Component || (J[0] == 0 && J[1] == 0 && J[2] == 0))
		{
			continue;
		}
		// N s and N m s to kg cm/s and kg cm2/s.
		Component->AddImpulseAtLocation(ShuntAxes::Vector(J, 100.0), Component->GetComponentTransform().TransformPosition(Body.Centre));
		Component->AddAngularImpulseInRadians(ShuntAxes::Spin(L, 10000.0));
	}
}

// ---- ground -----------------------------------------------------------------------------------------------------------------

void UShuntWorldSubsystem::LevelAdded(ULevel* Level, UWorld* InWorld)
{
	if (!Level || InWorld != GetWorld() || Levels.Contains(Level))
	{
		return;
	}
	FGround Ground;
	FPatch Patch;
	bool bFirst = true;
	for (const AActor* Actor : Level->Actors)
	{
		if (!Actor || Actor->FindComponentByClass<UShuntVehicleComponent>())
		{
			continue;
		}
		TInlineComponentArray<UPrimitiveComponent*> Components(Actor);
		for (const UPrimitiveComponent* Component : Components)
		{
			if (IsGround(Component) && !Extras.Contains(const_cast<UPrimitiveComponent*>(Component)))
			{
				Patch.Parts.Add(Component);
				if (bFirst)
				{
					// The core keeps vertices in single precision relative to this point.
					Ground.Origin = Component->Bounds.Origin;
					bFirst = false;
				}
				Collect(Component, Ground, Patch);
			}
		}
	}
	Levels.Add(Level, Send(Ground, Patch));
}

void UShuntWorldSubsystem::LevelRemoved(ULevel* Level, UWorld* InWorld)
{
	if (InWorld != GetWorld())
	{
		return;
	}
	for (auto It = Levels.CreateIterator(); It; ++It)
	{
		if (!Level || It.Key() == Level)
		{
			Forget(It.Value());
			It.RemoveCurrent();
		}
	}
}

void UShuntWorldSubsystem::AddGround(UPrimitiveComponent* Component)
{
	if (!Component || Extras.Contains(Component))
	{
		return;
	}
	for (const TPair<TWeakObjectPtr<ULevel>, FPatch>& Level : Levels)
	{
		if (Level.Value.Parts.Contains(Component))
		{
			return;
		}
	}
	FGround Ground;
	FPatch Patch;
	Ground.Origin = Component->Bounds.Origin;
	Collect(Component, Ground, Patch);
	Extras.Add(Component, Send(Ground, Patch));
}

void UShuntWorldSubsystem::RemoveGround(UPrimitiveComponent* Component)
{
	FPatch Patch;
	if (Extras.RemoveAndCopyValue(Component, Patch))
	{
		Forget(Patch);
	}
}

bool UShuntWorldSubsystem::IsGround(const UPrimitiveComponent* Component) const
{
	return Component && Component->IsRegistered() && Component->Mobility != EComponentMobility::Movable && Component->IsCollisionEnabled() && Component->GetCollisionResponseToChannel(ECC_Vehicle) == ECR_Block;
}

// A component tag such as "Shunt.Mud" wins over the surface type of the physical material, which wins over the project's default.
uint8 UShuntWorldSubsystem::SurfaceOf(const UPrimitiveComponent* Component) const
{
	for (const FName& Tag : Component->ComponentTags)
	{
		FString Name = Tag.ToString();
		if (Name.RemoveFromStart(TEXT("Shunt.")))
		{
			for (int32 Index = 0; Index < int32(UE_ARRAY_COUNT(SurfaceNames)); ++Index)
			{
				if (Name.Equals(SurfaceNames[Index], ESearchCase::IgnoreCase))
				{
					return uint8(Index);
				}
			}
			UE_LOG(LogShunt, Warning, TEXT("%s: there is no surface \"%s\". Known are Asphalt, WetAsphalt, Concrete, Gravel, Dirt, Mud, Sand, Grass, Snow, Ice, Metal, Rumble and Own1 to Own8."), *Component->GetPathName(), *Name);
		}
	}
	const UShuntSettings* Settings = GetDefault<UShuntSettings>();
	if (const FBodyInstance* Instance = Component->GetBodyInstance())
	{
		if (const UPhysicalMaterial* Material = Instance->GetSimplePhysicalMaterial())
		{
			if (const EShuntSurface* Surface = Settings->Surfaces.Find(Material->SurfaceType))
			{
				return uint8(*Surface);
			}
		}
	}
	return uint8(Settings->DefaultSurface);
}

// Of bodywork that rubs on it: what its own physical material says, or 0 to let the core choose by the surface.
float UShuntWorldSubsystem::FrictionOf(const UPrimitiveComponent* Component) const
{
	const FBodyInstance* Instance = Component->GetBodyInstance();
	const UPhysicalMaterial* Material = Instance ? Instance->GetSimplePhysicalMaterial() : nullptr;
	return Material && Material != GEngine->DefaultPhysMaterial ? Material->Friction : 0.f;
}

// The corners run counter-clockwise in the core's axes seen from outside. Mirroring the y axis turns them round once more, so
// here a triangle faces the side that (B - A) x (C - A) points away from.
void UShuntWorldSubsystem::FGround::Triangle(FVector A, FVector B, FVector C, const FVector& Outward, uint8 Surface)
{
	if (FVector::DotProduct(FVector::CrossProduct(B - A, C - A), Outward) > 0)
	{
		Swap(B, C);
	}
	for (const FVector& P : { A, B, C })
	{
		float V[3];
		ShuntAxes::Vector(P - Origin, V);
		Indices.Add(Vertices.Num() / 3);
		Vertices.Append(V, 3);
	}
	Surfaces.Add(Surface);
}

void UShuntWorldSubsystem::Collect(const UPrimitiveComponent* Component, FGround& Ground, FPatch& Patch) const
{
	if (const ULandscapeHeightfieldCollisionComponent* Landscape = Cast<ULandscapeHeightfieldCollisionComponent>(Component))
	{
		CollectLandscape(Landscape, Patch);
		return;
	}
	UBodySetup* Setup = const_cast<UPrimitiveComponent*>(Component)->GetBodySetup();
	if (!Setup)
	{
		return;
	}
	const uint8 Surface = SurfaceOf(Component);
	if (const UInstancedStaticMeshComponent* Instances = Cast<UInstancedStaticMeshComponent>(Component))
	{
		for (int32 Index = 0; Index < Instances->GetInstanceCount(); ++Index)
		{
			FTransform ToWorld;
			if (Instances->GetInstanceTransform(Index, ToWorld, true))
			{
				CollectShapes(Setup, ToWorld, Surface, Ground);
			}
		}
		return;
	}
	CollectShapes(Setup, Component->GetComponentTransform(), Surface, Ground);
}

// Vehicles drive on the detailed ("complex") collision where there is one, else on the simple shapes.
void UShuntWorldSubsystem::CollectShapes(UBodySetup* Setup, const FTransform& ToWorld, uint8 Surface, FGround& Ground) const
{
	// Scale may mirror a shape, which turns its normals round if they are carried along as directions. So they go as points.
	const auto Add = [&](const FVector& A, const FVector& B, const FVector& C, const FVector& Outward)
	{
		const FVector Middle = (A + B + C) / 3.0;
		Ground.Triangle(ToWorld.TransformPosition(A), ToWorld.TransformPosition(B), ToWorld.TransformPosition(C), ToWorld.TransformPosition(Middle + Outward) - ToWorld.TransformPosition(Middle), Surface);
	};
	bool bDetailed = false;
	if (Setup->GetCollisionTraceFlag() != CTF_UseSimpleAsComplex)
	{
		for (const Chaos::FTriangleMeshImplicitObjectPtr& Mesh : Setup->TriMeshGeometries)
		{
			if (!Mesh)
			{
				continue;
			}
			bDetailed = true;
			const auto& Particles = Mesh->Particles();
			const auto Triangles = [&](const auto& Indices)
			{
				for (int32 Face = 0; Face < Indices.Num(); ++Face)
				{
					const auto Corner = [&](int32 Which) { const auto& P = Particles.GetX(Indices[Face][Which]); return FVector(P[0], P[1], P[2]); };
					const Chaos::FVec3 Normal = Mesh->GetFaceNormal(Face);
					Add(Corner(0), Corner(1), Corner(2), FVector(Normal[0], Normal[1], Normal[2]));
				}
			};
			if (Mesh->Elements().RequiresLargeIndices())
			{
				Triangles(Mesh->Elements().GetLargeIndexBuffer());
			}
			else
			{
				Triangles(Mesh->Elements().GetSmallIndexBuffer());
			}
		}
	}
	if (bDetailed)
	{
		return;
	}
	const auto Box = [&](const FTransform& Local, const FVector& Half)
	{
		for (int32 Axis = 0; Axis < 3; ++Axis)
		{
			for (const double Side : { -1.0, 1.0 })
			{
				FVector N = FVector::ZeroVector, U = FVector::ZeroVector, V = FVector::ZeroVector;
				N[Axis] = Side * Half[Axis];
				U[(Axis + 1) % 3] = Half[(Axis + 1) % 3];
				V[(Axis + 2) % 3] = Half[(Axis + 2) % 3];
				const FVector P[4] = { Local.TransformPosition(N - U - V), Local.TransformPosition(N + U - V), Local.TransformPosition(N + U + V), Local.TransformPosition(N - U + V) };
				const FVector Outward = Local.TransformVector(N);
				Add(P[0], P[1], P[2], Outward);
				Add(P[0], P[2], P[3], Outward);
			}
		}
	};
	for (const FKBoxElem& Elem : Setup->AggGeom.BoxElems)
	{
		Box(Elem.GetTransform(), FVector(Elem.X, Elem.Y, Elem.Z) * 0.5);
	}
	for (const FKConvexElem& Elem : Setup->AggGeom.ConvexElems)
	{
		const TArray<int32> Indices = Elem.GetChaosConvexIndices();
		const FTransform Local = Elem.GetTransform();
		FVector Centre = FVector::ZeroVector;
		for (const FVector& P : Elem.VertexData)
		{
			Centre += P / Elem.VertexData.Num();
		}
		for (int32 Index = 0; Index + 2 < Indices.Num(); Index += 3)
		{
			const FVector A = Elem.VertexData[Indices[Index]], B = Elem.VertexData[Indices[Index + 1]], C = Elem.VertexData[Indices[Index + 2]];
			Add(Local.TransformPosition(A), Local.TransformPosition(B), Local.TransformPosition(C), Local.TransformVector((A + B + C) / 3.0 - Centre));
		}
	}
	// Balls and capsules: rings of flat faces, 16 around. A ball is a capsule without a straight part.
	const auto Capsule = [&](const FTransform& Local, double Radius, double Length)
	{
		TArray<FVector2D> Outline;      // distance from the axis and height, from the top to the bottom
		for (int32 Step = 0; Step <= 8; ++Step)
		{
			const double Angle = UE_DOUBLE_PI * Step / 8;
			const FVector2D P(Radius * FMath::Sin(Angle), Radius * FMath::Cos(Angle));
			if (Step <= 4)
			{
				Outline.Add(P + FVector2D(0, 0.5 * Length));
			}
			if (Step >= 4 && (Step > 4 || Length > 0))
			{
				Outline.Add(P - FVector2D(0, 0.5 * Length));
			}
		}
		constexpr int32 Around = 16;
		const auto At = [&](int32 Ring, int32 Turn)
		{
			const double Angle = 2.0 * UE_DOUBLE_PI * Turn / Around;
			return Local.TransformPosition(FVector(Outline[Ring].X * FMath::Cos(Angle), Outline[Ring].X * FMath::Sin(Angle), Outline[Ring].Y));
		};
		const FVector Centre = Local.TransformPosition(FVector::ZeroVector);
		for (int32 Ring = 0; Ring + 1 < Outline.Num(); ++Ring)
		{
			for (int32 Turn = 0; Turn < Around; ++Turn)
			{
				const FVector A = At(Ring, Turn), B = At(Ring, Turn + 1), C = At(Ring + 1, Turn + 1), D = At(Ring + 1, Turn);
				Add(A, B, C, (A + B + C) / 3.0 - Centre);
				Add(A, C, D, (A + C + D) / 3.0 - Centre);
			}
		}
	};
	for (const FKSphereElem& Elem : Setup->AggGeom.SphereElems)
	{
		Capsule(Elem.GetTransform(), Elem.Radius, 0.0);
	}
	for (const FKSphylElem& Elem : Setup->AggGeom.SphylElems)
	{
		Capsule(Elem.GetTransform(), Elem.Radius, Elem.Length);
	}
}

// A landscape component is a square of height samples: it goes over as a heightfield, which soft ground needs to keep its ruts.
bool UShuntWorldSubsystem::CollectLandscape(const ULandscapeHeightfieldCollisionComponent* Component, FPatch& Patch) const
{
	const ALandscapeProxy* Landscape = Cast<ALandscapeProxy>(Component->GetOwner());
	if (!Landscape)
	{
		return false;
	}
	const FBox Box = Component->Bounds.GetBox();
	const int32 Count = Component->CollisionSizeQuads + 1;
	const double Cell = (Box.Max.X - Box.Min.X) / FMath::Max(Count - 1, 1);
	if (Count < 2 || Cell <= 0)
	{
		return false;
	}
	// Rows go from right to left, since the core's y points to the left.
	const uint8 Surface = SurfaceOf(Component);
	TArray<float> Heights;
	TArray<uint8> Surfaces;
	Heights.SetNumZeroed(Count * Count);
	Surfaces.Init(Surface, (Count - 1) * (Count - 1));
	const UShuntSettings* Settings = GetDefault<UShuntSettings>();
	const FVector Corner(Box.Min.X, Box.Max.Y, 0);
	const auto Where = [&](double Column, double Row) { return FVector(FMath::Clamp(Corner.X + Column * Cell, Box.Min.X + 0.1, Box.Max.X - 0.1), FMath::Clamp(Corner.Y - Row * Cell, Box.Min.Y + 0.1, Box.Max.Y - 0.1), Box.Max.Z + 100.0); };
	for (int32 Row = 0; Row < Count; ++Row)
	{
		for (int32 Column = 0; Column < Count; ++Column)
		{
			const TOptional<float> Height = Landscape->GetHeightAtLocation(Where(Column, Row), EHeightfieldSource::Complex);
			// A hole in the landscape: far down, out of reach.
			Heights[Row * Count + Column] = float((Height.IsSet() ? Height.GetValue() - Box.Min.Z : -100000.0) * ShuntAxes::ToMetres);
		}
	}
	// The painted layer decides on the surface through its physical material. One look per 4 by 4 cells.
	if (Settings->Surfaces.Num() > 0)
	{
		FCollisionQueryParams Params(FName(TEXT("ShuntSurface")), true);
		Params.bReturnPhysicalMaterial = true;
		for (int32 Row = 0; Row < Count - 1; Row += 4)
		{
			for (int32 Column = 0; Column < Count - 1; Column += 4)
			{
				const FVector From = Where(Column + 2, Row + 2);
				FHitResult Hit;
				const UPhysicalMaterial* Material = nullptr;
				if (const_cast<ULandscapeHeightfieldCollisionComponent*>(Component)->LineTraceComponent(Hit, From, From - FVector(0, 0, Box.Max.Z - Box.Min.Z + 200.0), Params))
				{
					Material = Hit.PhysMaterial.Get();
				}
				const EShuntSurface* Found = Material ? Settings->Surfaces.Find(Material->SurfaceType) : nullptr;
				for (int32 Y = Row; Found && Y < FMath::Min(Row + 4, Count - 1); ++Y)
				{
					for (int32 X = Column; X < FMath::Min(Column + 4, Count - 1); ++X)
					{
						Surfaces[Y * (Count - 1) + X] = uint8(*Found);
					}
				}
			}
		}
	}
	double Origin[3];
	ShuntAxes::Point(FVector(Corner.X, Corner.Y, Box.Min.Z), Origin);
	const int32 Id = sh_world_add_heightfield(Core, Origin, Count, Count, float(Cell * ShuntAxes::ToMetres), Heights.GetData(), Surfaces.GetData(), Surface);
	if (Id >= 0)
	{
		Patch.Heightfields.Add(Id);
	}
	return Id >= 0;
}

UShuntWorldSubsystem::FPatch UShuntWorldSubsystem::Send(const FGround& Ground, FPatch Patch) const
{
	if (Ground.Surfaces.Num() > 0)
	{
		double Origin[3];
		ShuntAxes::Point(Ground.Origin, Origin);
		Patch.Mesh = sh_world_add_mesh(Core, Origin, Ground.Vertices.GetData(), Ground.Vertices.Num() / 3, Ground.Indices.GetData(), Ground.Surfaces.Num(), Ground.Surfaces.GetData(), 0);
	}
	return Patch;
}

void UShuntWorldSubsystem::Forget(const FPatch& Patch) const
{
	if (Patch.Mesh >= 0)
	{
		sh_world_remove_mesh(Core, Patch.Mesh);
	}
	for (const int32 Id : Patch.Heightfields)
	{
		sh_world_remove_heightfield(Core, Id);
	}
}
