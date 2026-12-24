// Drives the plugin in a stand-in world: see Unreal.h.
#include "ShuntSample.h"
#include "ShuntSoftGround.h"
#include "ShuntVehicleComponent.h"
#include "ShuntVehicleFileFactory.h"
#include "ShuntWorldSubsystem.h"
#include "Unreal.h"
#include "shunt/shunt.h"

void AActor::FinishSpawning(const FTransform& Where) { World->Place(this, Where); if (World->bPlaying) World->Play(this); }

namespace {
int Failures = 0;
const char* Part = "";
#define CHECK(Condition, ...) do { if (!(Condition)) { ++Failures; printf("FAIL %s: %s (", Part, #Condition); printf(__VA_ARGS__); printf(")\n"); } } while (0)

UStaticMesh* Cube() {
  static UStaticMesh* Mesh = [] {
    auto* M = NewObject<UStaticMesh>(nullptr, FName(u"Cube"));
    FKBoxElem Box; Box.X = Box.Y = Box.Z = 100; M->Setup.AggGeom.BoxElems.Add(Box); M->Box.BoxExtent = FVector(50, 50, 50);
    return M;
  }();
  return Mesh;
}

// A world with a game running in it.
struct FGame {
  UWorld* World = NewObject<UWorld>(nullptr);
  UShuntWorldSubsystem* Physics = NewObject<UShuntWorldSubsystem>(World);
  FGame() { World->Subsystems.push_back(Physics); World->Player = World->Place(NewObject<APlayerController>(World), FTransform()); World->Player->PlayerCameraManager = NewObject<APlayerCameraManager>(World); }
  ~FGame() { for (AActor* A : World->Spawned) for (UActorComponent* C : TInlineComponentArray<UActorComponent*>(A)) C->EndPlay(EEndPlayReason::Quit); static_cast<UWorldSubsystem*>(Physics)->Deinitialize(); }
  void Play() {
    FSubsystemCollectionBase Collection;
    static_cast<UWorldSubsystem*>(Physics)->Initialize(Collection);
    Physics->OnWorldBeginPlay(*World);
    World->bPlaying = true;
    for (AActor* A : std::vector<AActor*>(World->Spawned)) World->Play(A);
  }
  UStaticMeshComponent* Block(FVector Where, FVector Size, FRotator Turn = {}, const TCHAR* Tag = nullptr) {
    auto* Actor = NewObject<AStaticMeshActor>(World);
    auto* C = Actor->GetStaticMeshComponent();
    C->SetStaticMesh(Cube()); C->SetRelativeScale3D(Size / 100.0); C->SetMobility(EComponentMobility::Static);
    if (Tag) C->ComponentTags.Add(FName(Tag));
    World->Place(Actor, FTransform(Turn, Where));
    C->Relative = FTransform(FQuat(Turn), Where, Size / 100.0); C->Bounds = C->CalcBounds(C->GetComponentTransform());
    return C;
  }
  UShuntVehicleComponent* Car(FTransform Where, const TCHAR* Name, std::function<void(AActor*, UShuntVehicleComponent*)> Build = {}) {
    auto* Actor = NewObject<AActor>(World);
    auto* V = NewObject<UShuntVehicleComponent>(Actor);
    V->BuiltInVehicle = Name; V->bPlayerInput = false; Actor->RootComponent = V;
    if (Build) Build(Actor, V);
    World->Place(Actor, Where);
    if (World->bPlaying) World->Play(Actor);
    return V;
  }
  // One frame: the plugin's step, then the stand-in for Unreal's physics, which takes the pushes and moves its bodies along the ground.
  void Frame(double Dt = 1.0 / 60) {
    for (FTickFunction* T : std::vector<FTickFunction*>(FTickFunction::Registered)) T->ExecuteTick(float(Dt), LEVELTICK_All, ENamedThreads::GameThread, FGraphEventRef());
    for (const auto& O : UObject::All) if (auto* C = dynamic_cast<UPrimitiveComponent*>(O.get()); C && C->bSimulate && C->GetWorld() == World) {
      C->Velocity += C->Impulse / C->Mass; C->Velocity.Z = 0; C->Impulse = C->Angular = FVector();
      C->Relative = FTransform(C->Relative.GetRotation(), C->Relative.GetLocation() + C->Velocity * Dt, C->Relative.GetScale3D());
    }
    for (AActor* A : std::vector<AActor*>(World->Spawned)) if (A->PrimaryActorTick.TickGroup == TG_PostPhysics) A->Tick(float(Dt));
  }
  void Run(double Seconds) { for (int I = 0; I < Seconds * 60; ++I) Frame(); }
};

double Ray(UShuntWorldSubsystem* P, FVector From, FVector Direction, FVector& Normal) {      // centimetres to the ground, or -1
  const double O[3] = { From.X / 100, -From.Y / 100, From.Z / 100 }; const float D[3] = { float(Direction.X / 100), float(-Direction.Y / 100), float(Direction.Z / 100) }; float F, N[3]; int S;
  if (!sh_world_raycast(P->GetCore(), O, D, &F, N, &S)) return -1;
  Normal = FVector(N[0], -N[1], N[2]);
  return F * Direction.Size();
}

std::vector<UProceduralMeshComponent*> Drawn(AActor* A, const char* Prefix) { std::vector<UProceduralMeshComponent*> R; for (auto* M : TInlineComponentArray<UProceduralMeshComponent*>(A)) if (M->Name.rfind(Prefix, 0) == 0) R.push_back(M); return R; }

// Share of the triangles whose front, by Unreal's rule, is the side that the vertex normals point to.
double Fronts(const UProceduralMeshComponent* M) {
  int Good = 0, All = 0;
  for (const auto& [Id, S] : M->Sections) for (int32 I = 0; I < S.I.Num(); I += 3) {
    const FVector N = FVector::CrossProduct(S.V[S.I[I + 1]] - S.V[S.I[I]], S.V[S.I[I + 2]] - S.V[S.I[I]]);
    if (N.Size() < 1e-6) continue;
    ++All; Good += FVector::DotProduct(N, S.N[S.I[I]] + S.N[S.I[I + 1]] + S.N[S.I[I + 2]]) < 0;
  }
  return All ? double(Good) / All : 0;
}

void Driving() {
  Part = "driving";
  FGame G; G.Block({ 0, 0, -50 }, { 100000, 100000, 100 }, {}, u"Shunt.Asphalt"); G.Play();
  const FTransform Where(FRotator(0, 90, 0), FVector(1000, -2000, 0));      // facing +y
  auto* V = G.Car(Where, u"hatch");
  CHECK(V->GetId() >= 0, "%s", GLog.empty() ? "" : GLog.back().c_str());
  G.Run(2);
  const FVector Rest = V->GetComponentLocation();
  CHECK(FVector::Dist(Rest, Where.GetLocation()) < 3, "moved to %.1f %.1f %.1f", Rest.X, Rest.Y, Rest.Z);
  CHECK(V->GetWheels().Num() == 4 && V->GetWheels()[0].bOnGround, "%d wheels", V->GetWheels().Num());
  const FTransform Pose = V->GetComponentTransform();
  // Front left first, and left is -y in the car's axes. The contact point is on the ground.
  const FVector FL = V->GetWheels()[0].Transform.GetRelativeTransform(Pose).GetLocation(), RR = V->GetWheels()[3].Transform.GetRelativeTransform(Pose).GetLocation();
  CHECK(FL.Y < -60 && FL.X > -5 && RR.Y > 60 && RR.X < -200, "front left %.0f %.0f, rear right %.0f %.0f", FL.X, FL.Y, RR.X, RR.Y);
  CHECK(std::fabs(V->GetWheels()[0].Contact.Z) < 0.5 && FVector::Dist(V->GetWheels()[0].Contact, V->GetWheels()[0].Transform.GetLocation()) < 40, "contact at z %.2f", V->GetWheels()[0].Contact.Z);
  double Load = 0; for (const auto& W : V->GetWheels()) Load += W.Load;
  CHECK(Load > 9000 && Load < 16000, "wheels carry %.0f N", Load);
  V->Controls.Throttle = 1; G.Run(4);
  const FVector There = V->GetComponentLocation() - Rest;
  CHECK(There.Y > 1000 && std::fabs(There.X) < 100, "drove %.0f %.0f", There.X, There.Y);
  CHECK(V->GetState().Speed > 1000 && V->GetState().Velocity.Y > 1000 && V->GetWheels()[0].Spin > 0, "speed %.0f, velocity along y %.0f, spin %.0f", V->GetState().Speed, V->GetState().Velocity.Y, V->GetWheels()[0].Spin);
  // To the right is a turn of positive yaw: from +y towards -x.
  V->Controls.Throttle = 0.2f; V->Controls.Steer = 0.5f; G.Run(1.5);
  const double Yaw = FRotator(V->GetComponentQuat()).Yaw;
  CHECK(Yaw > 95 && V->GetState().AngularVelocity.Z > 0.05 && V->GetState().Acceleration.Y > 50 && V->GetState().Steer > 0, "yaw %.1f, rate %.2f, sideways %.0f, wheel %.2f", Yaw, V->GetState().AngularVelocity.Z, V->GetState().Acceleration.Y, V->GetState().Steer);
  CHECK(V->GetState().SteeringTorque > 0, "torque %.2f", V->GetState().SteeringTorque);
  // The visible wheels are where the wheels are, turned by their spin; the body's faces look outwards.
  AActor* A = V->GetOwner();
  const auto Wheels = Drawn(A, "ShuntWheel");
  CHECK(Wheels.size() == 4, "%zu", Wheels.size());
  for (int I = 0; I < 4; ++I) CHECK(FVector::Dist(Wheels[size_t(I)]->GetComponentLocation(), V->GetWheels()[I].Transform.GetLocation()) < 0.01, "wheel %d", I);
  for (int I = 0; I < 4; ++I) {      // the outer side of the rim (its own -y) looks away from the car
    const FVector Out = Pose.GetRotation().Inverse().RotateVector(FVector()), Side = V->GetComponentQuat().Inverse().RotateVector(Wheels[size_t(I)]->GetComponentQuat().RotateVector({ 0, -1, 0 })) + Out;
    CHECK(I % 2 ? Side.Y > 0.9 : Side.Y < -0.9, "wheel %d looks to %.2f", I, Side.Y);
    CHECK(Fronts(Wheels[size_t(I)]) > 0.97, "wheel %d: %.3f of the faces look outwards", I, Fronts(Wheels[size_t(I)]));
  }
  const auto Skin = Drawn(A, "ShuntBody");
  CHECK(Skin.size() == 1 && Fronts(Skin[0]) > 0.97, "%zu bodies, %.3f of the faces look outwards", Skin.size(), Skin.empty() ? 0 : Fronts(Skin[0]));
  double Low = 1e9, High = -1e9, Nose = -1e9; for (const auto& [Id, S] : Skin[0]->Sections) for (const FVector& P : S.V) { Low = std::min(Low, P.Z); High = std::max(High, P.Z); Nose = std::max(Nose, P.X); }
  CHECK(High > 130 && High < 180 && Low > 0 && Nose > 60 && Nose < 110, "from %.0f to %.0f cm high, nose at %.0f", Low, High, Nose);
  // The box for line traces ignores Unreal's bodies.
  auto* Box = A->FindComponentByClass<UBoxComponent>();
  CHECK(Box && Box->Enabled == ECollisionEnabled::QueryOnly && Box->Response[ECC_PhysicsBody] == ECR_Ignore && Box->Response[ECC_Pawn] == ECR_Block && Box->Extent.X > 150, "box");
  // Back to where it was, and the same again from a saved state.
  V->Place(Where, 500); V->Controls = FShuntControls();
  CHECK(FVector::Dist(V->GetComponentLocation(), Where.GetLocation()) < 1 && V->GetState().Velocity.Y > 490, "placed with %.0f", V->GetState().Velocity.Y);
  const TArray<uint8> Saved = G.Physics->SaveState(); G.Run(1); const uint64 Hash = sh_world_hash(G.Physics->GetCore());
  CHECK(G.Physics->RestoreState(Saved), "restore"); G.Run(1);
  CHECK(sh_world_hash(G.Physics->GetCore()) == Hash, "a second run from the saved state differs");
  CHECK(Narrow(*V->Describe()).find("\"mass\"") != std::string::npos, "describe");
}

void Crash() {
  Part = "crash";
  FGame G; G.Block({ 0, 0, -50 }, { 100000, 100000, 100 }); G.Block({ 2000, 0, 150 }, { 200, 2000, 300 }, {}, u"Shunt.Concrete"); G.Play();
  auto* V = G.Car(FTransform(FRotator(), { 0, 100, 0 }), u"sedan");
  int Hits = 0; float Most = 0; FVector Where; TArray<EShuntPanel> Lost;
  V->OnImpact.Add([&](float F, FVector P) { ++Hits; if (F > Most) { Most = F; Where = P; } });
  V->OnPanelTornOff.Add([&](EShuntPanel P) { Lost.Add(P); });
  const auto* Skin = Drawn(V->GetOwner(), "ShuntBody")[0];
  const int Before = Skin->Created; const FVector First = Skin->Sections.at(0).V[0];
  V->Place(V->GetComponentTransform(), 2500); G.Run(3);
  const FShuntDamage D = V->GetDamage();
  CHECK(Hits > 0 && Most > 1e5 && std::fabs(Where.X - 1900) < 60 && std::fabs(Where.Y - 100) < 120, "%d hits, %.0f N at %.0f %.0f %.0f", Hits, Most, Where.X, Where.Y, Where.Z);
  CHECK(D.Energy > 1e5 && V->GetComponentLocation().X < 1900, "%.0f J, stopped at %.0f", D.Energy, V->GetComponentLocation().X);
  CHECK(Skin->Created > Before && Skin->Updated > 0, "drawn %d and %d times", Skin->Created, Skin->Updated);
  double Moved = 0; for (const auto& [Id, S] : Skin->Sections) for (const FVector& P : S.V) { CHECK(std::isfinite(P.X) && P.Size() < 5000, "a vertex at %.0f %.0f %.0f", P.X, P.Y, P.Z); Moved = std::max(Moved, P.X); }
  CHECK(Moved < 90, "nose at %.0f, vertex 0 was at %.0f", Moved, First.X);
  CHECK(Lost.Num() == D.TornOff.Num(), "%d panels announced, %d gone", Lost.Num(), D.TornOff.Num());
  V->Repair(); CHECK(V->GetDamage().Energy == 0 && V->GetDamage().TornOff.Num() == 0, "repaired"); G.Run(0.1);
  double Nose = 0; for (const auto& [Id, S] : Skin->Sections) for (const FVector& P : S.V) Nose = std::max(Nose, P.X);
  CHECK(Nose > 80, "nose of the repaired car at %.0f", Nose);
}

void Pushing() {
  Part = "pushing a crate";
  FGame G; G.Block({ 0, 0, -50 }, { 100000, 100000, 100 }); G.Play();
  auto* Crate = G.Block({ 700, 40, 51 }, { 100, 100, 100 }); Crate->SetMobility(EComponentMobility::Movable); Crate->SetCollisionProfileName(u"PhysicsActor"); Crate->SetSimulatePhysics(true); Crate->SetMassOverrideInKg(NAME_None, 200);
  auto* V = G.Car(FTransform(FRotator(), { 0, 0, 0 }), u"hatch");
  G.Run(0.5); double Mass = 0; for (const auto& W : V->GetWheels()) Mass += W.Load / 9.81; V->Controls.Gear = 0; V->Place(V->GetComponentTransform(), 1000);
  FVector Got, Turned; const double Before = V->GetState().Velocity.X;
  for (int I = 0; I < 90; ++I) {
    G.Physics->Step(1.f / 60);
    Got += Crate->Impulse; Turned += Crate->Angular;
    Crate->Velocity += Crate->Impulse / Crate->Mass; Crate->Velocity.Z = 0; Crate->Impulse = Crate->Angular = FVector();
    Crate->Relative = FTransform(Crate->Relative.GetRotation(), Crate->Relative.GetLocation() + Crate->Velocity / 60.0, Crate->Relative.GetScale3D());
  }
  const double Lost = (Before - V->GetState().Velocity.X - 25) * Mass;      // it loses 25 cm/s by itself in this time
  CHECK(Crate->Velocity.X > 500, "the crate moves at %.0f", Crate->Velocity.X);
  CHECK(Got.X > 0 && std::fabs(Got.X / Lost - 1) < 0.05, "the crate got %.0f kg cm/s, the car lost %.0f", Got.X, Lost);
  CHECK(Turned.Z > 0, "pushed left of its middle, it turns to the right: %.0f", Turned.Z);
  // A body that Unreal moves on its own pushes the car, and gets nothing back.
  auto* Mover = G.Block({ -900, 0, 60 }, { 200, 300, 120 }); Mover->SetMobility(EComponentMobility::Movable); Mover->Velocity = FVector(400, 0, 0);
  V->Place(FTransform(), 0); Crate->Relative = FTransform(FQuat(), { 50000, 0, 50 }); Crate->Velocity = FVector();
  for (int I = 0; I < 120; ++I) { G.Physics->Step(1.f / 60); Mover->Relative = FTransform(FQuat(), Mover->Relative.GetLocation() + Mover->Velocity / 60.0, Mover->Relative.GetScale3D()); }
  CHECK(V->GetComponentLocation().X > 50 && Mover->Impulse.Size() == 0, "the car moved %.0f, the mover got %.0f", V->GetComponentLocation().X, Mover->Impulse.Size());
}

void Ground() {
  Part = "ground";
  FGame G; FVector N;
  auto Shape = [&](FVector Where, std::function<void(UStaticMesh*)> Fill, FVector Scale = FVector(1, 1, 1), FRotator Turn = {}) {
    auto* C = G.Block(Where, { 100, 100, 100 }, Turn); C->Relative = FTransform(FQuat(Turn), Where, Scale);
    auto* M = NewObject<UStaticMesh>(nullptr); Fill(M); C->SetStaticMesh(M); return C;
  };
  Shape({ 0, 0, 0 }, [](UStaticMesh* M) { FKSphereElem S; S.Radius = 100; S.Center = { 0, 0, 50 }; M->Setup.AggGeom.SphereElems.Add(S); });
  Shape({ 1000, 0, 0 }, [](UStaticMesh* M) { FKSphylElem S; S.Radius = 50; S.Length = 200; M->Setup.AggGeom.SphylElems.Add(S); }, FVector(1, 1, 1), FRotator(90, 0, 0));      // lying along x
  Shape({ 2000, 0, 0 }, [](UStaticMesh* M) { FKConvexElem S; for (int I = 0; I < 8; ++I) S.VertexData.Add(FVector(I & 1 ? 100 : 0, I & 2 ? 100 : 0, I & 4 ? 100 : 0)); for (int I : { 0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3 }) S.Faces.Add(I); M->Setup.AggGeom.ConvexElems.Add(S); }, FVector(1, 1, 2));
  const auto Sheet = [](UStaticMesh* M) {      // two triangles that look up
    auto T = std::make_shared<Chaos::FTriangleMeshImplicitObject>(); T->P.X = TArray<FVector3f>{ { -100, -100, 20 }, { 100, -100, 20 }, { 100, 100, 20 }, { -100, 100, 20 } };
    T->E.Small = TArray<Chaos::TVec3<uint16>>{ { { 0, 1, 2 } }, { { 0, 2, 3 } } }; M->Setup.TriMeshGeometries.Add(T); FKBoxElem B; B.X = B.Y = B.Z = 1000; M->Setup.AggGeom.BoxElems.Add(B); };
  Shape({ 3000, 0, 0 }, Sheet);
  Shape({ 4000, 0, 0 }, Sheet, FVector(-1, 1, 1));      // mirrored
  auto* Ignored = G.Block({ 5000, 0, 0 }, { 200, 200, 200 }); Ignored->SetCollisionResponseToChannel(ECC_Vehicle, ECR_Ignore);
  auto* Forest = NewObject<AActor>(G.World); auto* Trees = NewObject<UInstancedStaticMeshComponent>(Forest); Forest->RootComponent = Trees; Trees->SetStaticMesh(Cube()); Trees->SetMobility(EComponentMobility::Static);
  Trees->Instances = TArray<FTransform>{ FTransform(FQuat(), { 0, 0, 0 }), FTransform(FQuat(), { 0, 500, 30 }) }; G.World->Place(Forest, FTransform(FQuat(), { 6000, 0, 0 }));
  auto* Land = NewObject<ALandscapeProxy>(G.World); Land->Height = [](double X, double Y) { return 100 + 0.1 * (X - 10000) + 0.2 * Y; };
  auto* Piece = NewObject<ULandscapeHeightfieldCollisionComponent>(Land); Land->RootComponent = Piece; Piece->SetMobility(EComponentMobility::Static); Piece->CollisionSizeQuads = 63; Piece->ComponentTags.Add(FName(u"Shunt.Grass"));
  G.World->Place(Land, FTransform(FQuat(), { 10000, 0, 0 })); Piece->Bounds.Origin = { 10000 + 3150, 3150, 100 + 315 + 630 }; Piece->Bounds.BoxExtent = { 3150, 3150, 945 };
  G.Play();
  const auto Down = [&](double X, double Y) { return 3000 - Ray(G.Physics, { X, Y, 3000 }, { 0, 0, -6000 }, N); };
  double Z = Down(3, 5); CHECK(std::fabs(Z - 150) < 2 && N.Z > 0.95, "ball %.1f, %.2f", Z, N.Z);
  Z = Down(70, 0); CHECK(std::fabs(Z - (50 + std::sqrt(1e4 - 4900))) < 5 && N.X > 0.5, "side of the ball %.1f, %.2f", Z, N.X);
  Z = Down(1130, 2); CHECK(std::fabs(Z - 33) < 12 && N.X > 0.2, "end of the capsule %.1f, %.2f", Z, N.X); Z = Down(1050, 1); CHECK(std::fabs(Z - 50) < 1.5 && N.Z > 0.95, "capsule %.1f", Z);
  Z = Down(2050, 50); CHECK(std::fabs(Z - 200) < 0.1 && N.Z > 0.99, "convex %.1f", Z); double S = Ray(G.Physics, { 2050, -500, 100 }, { 0, 1000, 0 }, N); CHECK(std::fabs(S - 500) < 0.1 && N.Y < -0.99, "side of the convex %.1f, %.2f", S, N.Y);
  Z = Down(3050, 20); CHECK(std::fabs(Z - 20) < 0.1 && N.Z > 0.99, "triangles %.1f, %.2f", Z, N.Z); Z = Down(4050, 20); CHECK(std::fabs(Z - 20) < 0.1 && N.Z > 0.99, "mirrored triangles %.1f, %.2f", Z, N.Z);
  CHECK(Ray(G.Physics, { 5000, 0, 1000 }, { 0, 0, -3000 }, N) < 0, "ignored collision is there");
  Z = Down(6010, 510); CHECK(std::fabs(Z - 80) < 0.1, "instance %.1f", Z);
  for (const FVector& P : { FVector(11000, 500, 0), FVector(12345, 4321, 0), FVector(16200, 60, 0) }) { Z = Down(P.X, P.Y); const double H = Land->Height(P.X, P.Y); CHECK(std::fabs(Z - H) < 1 && std::fabs(N.Y / N.Z + 0.2) < 0.01, "landscape %.1f instead of %.1f, slope %.3f", Z, H, N.Y / N.Z); }
  auto* V = G.Car(FTransform(FQuat(), { 12000, 3000, Land->Height(12000, 3000) + 80 }), u"buggy"); V->Controls.Handbrake = 1; G.Run(1.5);
  CHECK(V->GetWheels()[2].bOnGround && V->GetWheels()[2].Surface == EShuntSurface::Grass, "surface %d", int(V->GetWheels()[2].Surface));
  // Levels that come and go, and ground that is spawned.
  auto* Late = NewObject<ULevel>(G.World); auto* Bridge = NewObject<AStaticMeshActor>(G.World); Bridge->World = G.World; auto* C = Bridge->GetStaticMeshComponent(); C->SetStaticMesh(Cube()); C->SetMobility(EComponentMobility::Static); C->RegisterComponent(); C->Relative = FTransform(FQuat(), { 0, 9000, 0 }); C->Bounds = C->CalcBounds(C->GetComponentTransform()); Late->Actors.Add(Bridge);
  CHECK(Ray(G.Physics, { 0, 9000, 1000 }, { 0, 0, -3000 }, N) < 0, "too early");
  FWorldDelegates::LevelAddedToWorld.Broadcast(Late, G.World); Z = Down(0, 9000); CHECK(std::fabs(Z - 50) < 0.1, "streamed level %.1f", Z);
  FWorldDelegates::PreLevelRemovedFromWorld.Broadcast(Late, G.World); CHECK(Ray(G.Physics, { 0, 9000, 1000 }, { 0, 0, -3000 }, N) < 0, "level is still there");
  G.Physics->AddGround(C); CHECK(std::fabs(Down(0, 9000) - 50) < 0.1, "added"); G.Physics->RemoveGround(C); CHECK(Ray(G.Physics, { 0, 9000, 1000 }, { 0, 0, -3000 }, N) < 0, "not removed");
}

// A mesh of the user's own: a plain box around the car, with a wheel mesh and a door that has a mesh of its own.
void OwnMesh() {
  Part = "own mesh";
  const auto Grid = [](FVector Low, FVector High, int Count) {
    auto* M = NewObject<UStaticMesh>(nullptr); FStaticMeshLODResources L;
    for (int Axis = 0; Axis < 3; ++Axis) for (int Side = 0; Side < 2; ++Side) {
      const int U = (Axis + 1) % 3, W = (Axis + 2) % 3; const uint32 First = uint32(L.VertexBuffers.PositionVertexBuffer.V.size());
      for (int I = 0; I <= Count; ++I) for (int J = 0; J <= Count; ++J) { FVector P; P[Axis] = Side ? High[Axis] : Low[Axis]; P[U] = Low[U] + (High[U] - Low[U]) * I / Count; P[W] = Low[W] + (High[W] - Low[W]) * J / Count; L.VertexBuffers.PositionVertexBuffer.V.push_back({ float(P.X), float(P.Y), float(P.Z) }); L.VertexBuffers.StaticMeshVertexBuffer.UV.push_back({ float(I), float(J) }); }
      for (int I = 0; I < Count; ++I) for (int J = 0; J < Count; ++J) { const uint32 A = First + uint32(I * (Count + 1) + J), B = A + uint32(Count) + 1; for (uint32 X : Side ? std::vector<uint32>{ A, B + 1, B, A, A + 1, B + 1 } : std::vector<uint32>{ A, B, B + 1, A, B + 1, A + 1 }) L.IndexBuffer.I.push_back(X); }
    }
    FStaticMeshSection S; S.NumTriangles = uint32(L.IndexBuffer.I.size() / 3); S.MaterialIndex = 3; L.Sections.Add(S); M->Data.LODResources.Add(L); return M;
  };
  FGame G; G.Block({ 0, 0, -50 }, { 100000, 100000, 100 }); G.Block({ 2000, 0, 150 }, { 200, 2000, 300 }); G.Play();
  UStaticMeshComponent *Shell = nullptr, *Door = nullptr, *Wheel = nullptr; auto* Paint = NewObject<UMaterialInterface>(nullptr);
  auto* V = G.Car(FTransform(FRotator(), { 0, 0, 0 }), u"sedan", [&](AActor* A, UShuntVehicleComponent* C) {
    Shell = NewObject<UStaticMeshComponent>(A); Shell->SetupAttachment(C); Shell->SetStaticMesh(Grid({ -350, -90, 25 }, { 85, 90, 140 }, 24)); Shell->SetMaterial(3, Paint);
    Door = NewObject<UStaticMeshComponent>(A); Door->SetupAttachment(C); Door->SetStaticMesh(Grid({ -10, -3, -30 }, { 90, 3, 30 }, 6)); Door->Relative = FTransform(FQuat(), { -170, -92, 70 }, { 1, -1, 1 }); Door->ComponentTags.Add(FName(u"DoorFrontLeft"));
    Wheel = NewObject<UStaticMeshComponent>(A); Wheel->SetupAttachment(C); Wheel->SetStaticMesh(Cube()); Wheel->ComponentTags.Add(FName(u"ShuntWheel1"));
  });
  const auto Own = Drawn(V->GetOwner(), "ShuntOwnBody");
  CHECK(Own.size() == 2 && !Shell->bShown && !Door->bShown && Drawn(V->GetOwner(), "ShuntBody").empty() && Drawn(V->GetOwner(), "ShuntWheel").size() == 3, "%zu own bodies", Own.size());
  CHECK(Own[0]->GetMaterial(0) == Paint, "material"); CHECK(Fronts(Own[0]) > 0.98 && Fronts(Own[1]) > 0.98, "%.3f and %.3f of the faces look outwards", Fronts(Own[0]), Fronts(Own[1]));
  const auto Size = [](const UProceduralMeshComponent* M) { double Low = 1e9, High = -1e9; for (const auto& [Id, S] : M->Sections) for (const FVector& P : S.V) { Low = std::min(Low, P.X); High = std::max(High, P.X); } return High - Low; };
  CHECK(std::fabs(Size(Own[0]) - 435) < 3 && std::fabs(Size(Own[1]) - 100) < 1, "%.1f and %.1f cm long", Size(Own[0]), Size(Own[1]));
  G.Run(0.2); CHECK(FVector::Dist(Wheel->GetComponentLocation(), V->GetWheels()[1].Transform.GetLocation()) < 0.1 && V->GetWheels()[1].Transform.GetLocation().Y > 50, "own wheel");
  V->Place(V->GetComponentTransform(), 2500); G.Run(2);
  CHECK(Size(Own[0]) < 405 || V->GetDamage().TornOff.Num() > 0, "%.1f cm long after the crash", Size(Own[0]));
  // Without readable vertices it says what to do and draws the generated body.
  GLog.clear(); auto* W = G.Car(FTransform(FRotator(), { 0, 800, 0 }), u"sedan", [&](AActor* A, UShuntVehicleComponent* C) { auto* M = Grid({ -350, -90, 25 }, { 85, 90, 140 }, 4); M->Data.LODResources[0].VertexBuffers.PositionVertexBuffer.bCPU = false; auto* S = NewObject<UStaticMeshComponent>(A); S->SetupAttachment(C); S->SetStaticMesh(M); });
  CHECK(GLog.size() == 1 && GLog[0].find("Allow CPU Access") != std::string::npos && Drawn(W->GetOwner(), "ShuntBody").size() == 1, "%zu messages", GLog.size());
}

void Trailers() {
  Part = "trailers and detail";
  FGame G; G.Block({ 0, 0, -50 }, { 200000, 100000, 100 }); G.Play();
  auto* Truck = G.Car(FTransform(FRotator(0, 180, 0), { 0, 0, 0 }), u"truck"); auto* Trailer = G.Car(FTransform(FRotator(), { 3000, 3000, 0 }), u"semitrailer"); G.Run(0.5);
  CHECK(Truck->Hitch(Trailer), "cannot hitch"); G.Run(1); Truck->Controls.Throttle = 1; G.Run(6);
  CHECK(Truck->GetComponentLocation().X < -500 && Trailer->GetComponentLocation().X < 3000 && std::fabs(Trailer->GetComponentLocation().Y) < 100, "truck at %.0f, trailer at %.0f %.0f", Truck->GetComponentLocation().X, Trailer->GetComponentLocation().X, Trailer->GetComponentLocation().Y);
  Trailer->Unhitch(true); Truck->Controls = FShuntControls();
  auto* Bike = G.Car(FTransform(FRotator(), { 0, 5000, 0 }), u"bike"); G.World->Player->PlayerCameraManager->Where = { 0, -20000, 0 }; G.Run(1);
  CHECK(Bike->GetWheels().Num() == 2 && Drawn(Bike->GetOwner(), "ShuntFork").size() >= 1 && Bike->GetComponentQuat().GetUpVector().Z > 0.98, "bike");
  // A tracked vehicle: 68 shoes a side, generated or the user's own, until a track comes off.
  auto* Tracked = G.Car(FTransform(FRotator(), { 0, 7000, 0 }), u"crawler"); UStaticMeshComponent* Shoe = nullptr;
  auto* Own = G.Car(FTransform(FRotator(), { 0, 8000, 0 }), u"crawler", [&](AActor* A, UShuntVehicleComponent* C) { Shoe = NewObject<UStaticMeshComponent>(A); Shoe->SetupAttachment(C); Shoe->SetStaticMesh(Cube()); Shoe->ComponentTags.Add(FName(u"ShuntShoe")); });
  Tracked->Controls.Throttle = Own->Controls.Throttle = 1; G.Run(2);
  const auto Belts = Drawn(Tracked->GetOwner(), "ShuntTrack"); CHECK(Belts.size() == 2 && Belts[0]->Sections.size() >= 1 && Belts[0]->Sections[0].V.Num() % 68 == 0, "%zu belts", Belts.size());
  if (Belts.size() == 2) { double Low = 1e9, High = -1e9, Side = 0; const auto& V = Belts[0]->Sections[0].V; for (const FVector& P : V) { Low = std::min(Low, P.Z); High = std::max(High, P.Z); Side += P.Y / V.Num(); }
    CHECK(Low > -6 && Low < 5 && High > 60 && High < 110 && std::fabs(Side + 108) < 5 && Tracked->GetComponentLocation().X > 300, "shoes between %.1f and %.1f, side %.1f", Low, High, Side); }
  TInlineComponentArray<UInstancedStaticMeshComponent*> Many(Own->GetOwner()); CHECK(Many.Num() == 2 && Many[0]->GetInstanceCount() == 68 && Many[0]->GetStaticMesh() == Shoe->GetStaticMesh() && !Shoe->bShown && Drawn(Own->GetOwner(), "ShuntBody").size() == 1, "%d own belts", Many.Num());
  Tracked->CutTire(4); Own->CutTire(4); G.Run(0.2); CHECK(!Belts[0]->bShown && Belts[1]->bShown && Many[0]->GetInstanceCount() == 0 && Many[1]->GetInstanceCount() == 68, "a track that does not come off");
  auto* Bad = G.Car(FTransform(FRotator(), { 0, 9000, 0 }), u"no such thing"); CHECK(Bad->GetId() == -1, "made a vehicle from nothing"); G.Run(0.1);
}

void Sample() {
  Part = "sample";
  FGame G; auto* Place = NewObject<AShuntProvingGround>(G.World); G.World->Place(Place, FTransform()); G.Play();
  auto* Car = Cast<AShuntCar>(G.World->Player->Pawn); CHECK(Car, "no car"); if (!Car) return;
  G.Run(1); CHECK(std::fabs(Car->Vehicle->GetComponentLocation().Z) < 3 && Car->Vehicle->GetWheels()[0].bOnGround, "car at z %.1f", Car->Vehicle->GetComponentLocation().Z);
  G.World->Player->Down["W"] = 1; G.Run(9);
  CHECK(Car->Vehicle->GetDamage().Energy > 1e4, "drove to %.0f, %.0f J of damage", Car->Vehicle->GetComponentLocation().X, Car->Vehicle->GetDamage().Energy);
  G.World->Player->Down.clear(); G.World->Player->Pressed["R"] = true; Car->Tick(0.016f); G.World->Player->Pressed.clear();
  CHECK(Car->Vehicle->GetDamage().Energy == 0 && std::fabs(Car->Vehicle->GetComponentLocation().X + 3000) < 1, "not back at the start");
  G.World->Player->Down["Gamepad_LeftX"] = 1; G.World->Player->Down["Gamepad_RightTriggerAxis"] = 0.4f; G.Run(3);
  CHECK(Car->Vehicle->Controls.Device == EShuntDevice::Gamepad && FRotator(Car->Vehicle->GetComponentQuat()).Yaw > 5, "gamepad: yaw %.1f", FRotator(Car->Vehicle->GetComponentQuat()).Yaw);
  // The mud pit is in a gap of the ground, and the crates are pushed.
  FVector N; const double Mud = 1000 - Ray(G.Physics, { 3000, 1000, 1000 }, { 0, 0, -3000 }, N); CHECK(std::fabs(Mud) < 0.1, "mud at %.1f", Mud);
  Car->Vehicle->Place(FTransform(FRotator(), { 2500, 1000, 0 })); G.Run(1); CHECK(Car->Vehicle->GetWheels()[0].Surface == EShuntSurface::Mud && G.Physics->GetRutDepth(Car->Vehicle->GetWheels()[0].Contact) > 1, "stands on %d", int(Car->Vehicle->GetWheels()[0].Surface));
  int Crates = 0; for (AActor* A : G.World->Spawned) Crates += dynamic_cast<AStaticMeshActor*>(A) != nullptr; CHECK(Crates == 12, "%d crates", Crates);
}

// A pit of the user's own soil: a car leaves ruts, both ways to read them agree, and the mesh follows them.
void SoftGround() {
  Part = "soft ground";
  FGame G; G.Block({ 0, 0, -50 }, { 40000, 40000, 100 }, {}, u"Shunt.Asphalt");
  auto* Placed = NewObject<AShuntSoftGround>(G.World); Placed->Size = { 300, 300 }; G.World->Place(Placed, FTransform(FQuat(), { 0, 9000, 0 }));      // one that belongs to the level
  CHECK(Placed->Mesh->Sections.size() == 1 && Placed->Mesh->Sections[0].V.Num() == 4, "%zu pieces in the editor", Placed->Mesh->Sections.size());
  G.Play();
  const FShuntSurfaceValues Mud = G.Physics->GetSurface(EShuntSurface::Mud); CHECK(Mud.Density > 1000 && Mud.Depth > 0.2f && Mud.Kphi > 0, "%g %g %g", Mud.Density, Mud.Depth, Mud.Kphi);
  FShuntSurfaceValues Clay = Mud; Clay.Depth = 0.12f; CHECK(G.Physics->SetSurface(EShuntSurface::Own2, Clay) && G.Physics->GetSurface(EShuntSurface::Own2).Depth == 0.12f, "own surface");
  Clay.Grip = -1; CHECK(!G.Physics->SetSurface(EShuntSurface::Own2, Clay) && GLog.back().find("Own2") != std::string::npos, "took a negative grip");
  const FTransform Middle(FQuat(), { 1201, -302, 0 });      // between two cells
  auto* Pit = G.World->SpawnActorDeferred<AShuntSoftGround>(AShuntSoftGround::StaticClass(), Middle); Pit->Surface = EShuntSurface::Own2; Pit->Size = { 2100, 900 }; Pit->FinishSpawning(Middle);
  const int Meshes = [&] { G.Physics->AddGround(Placed->Box); int N = 0; for (const auto& C : TInlineComponentArray<UBoxComponent*>(Placed)) N += C != nullptr; return N; }(); CHECK(Meshes == 1, "%d", Meshes);
  auto* V = G.Car(FTransform(FQuat(), { 0, -300, 0 }), u"sedan"); V->Place(V->GetComponentTransform(), 900); V->Controls.Throttle = 0.4f; const int32 Version = G.Physics->GetRutVersion(); G.Run(1.2);
  const FShuntWheel W = V->GetWheels()[3]; const float Deep = G.Physics->GetRutDepth(W.Contact);
  CHECK(W.Surface == EShuntSurface::Own2 && G.Physics->GetRutVersion() > Version && Deep > 2 && Deep < 15, "on %d, %.2f cm deep at %.0f %.0f", int(W.Surface), Deep, W.Contact.X, W.Contact.Y);
  TArray<float> All; G.Physics->ReadRuts(10, -140, 400, 190, All); int Wrong = 0, Pressed = 0;
  for (int Y = 0; Y < 190; Y += 3) for (int X = 0; X < 400; X += 7) { const float D = G.Physics->GetRutDepth(FVector((10 + X + 0.5) * 6.25, (-140 + Y + 0.5) * 6.25, 0)); Wrong += std::fabs(D - All[Y * 400 + X]) > 1e-3; Pressed += D != 0; }
  CHECK(Wrong == 0 && Pressed > 50, "%d cells wrong, %d pressed", Wrong, Pressed);
  double Low = 0, High = 0, Off = 0; CHECK(Pit->Mesh->Sections.size() == 18 && Fronts(Pit->Mesh) == 1, "%zu pieces, %.3f look up", Pit->Mesh->Sections.size(), Fronts(Pit->Mesh));
  for (const auto& [Id, S] : Pit->Mesh->Sections) for (int32 I = 0; I < S.V.Num(); ++I) {
    const FVector P = S.V[I] + Middle.GetLocation(); Low = std::min(Low, P.Z); High = std::max(High, P.Z); CHECK(std::fabs(S.UV1[I].X + P.Z) < 1e-3, "second UV set");
    if (std::fabs(S.V[I].X) > 1040 || std::fabs(S.V[I].Y) > 440) continue;
    Off = std::max(Off, std::fabs(P.Z + G.Physics->GetRutDepth(P)));
  }
  CHECK(Low < -2 && Low > -20 && High < 8 && Off < 0.01, "from %.1f to %.1f, %.3f beside the ground", Low, High, Off);
  const TArray<uint8> Saved = G.Physics->SaveState(); G.Physics->ClearRuts(); G.Run(0.02); CHECK(G.Physics->GetRutDepth(FVector(W.Contact.X, W.Contact.Y, 0)) < Deep, "ruts are still there");
  CHECK(G.Physics->RestoreState(Saved) && G.Physics->GetRutDepth(W.Contact) == Deep, "restored %.2f", G.Physics->GetRutDepth(W.Contact));
}

// What wears a tire through or pierces it is heard of, although the body stays as it is. Bodywork slides as the material of the ground says.
void Tires() {
  Part = "tires and friction";
  FGame G; G.Block({ 0, 0, -50 }, { 100000, 100000, 100 }); G.Play(); auto* V = G.Car(FTransform(FQuat(), { 0, 0, 0 }), u"hatch"); int Flat = -1, Times = 0; V->OnTireFlat.Add([&](int32 W) { Flat = W; ++Times; });
  G.Run(0.5); sh_vehicle_cut_tire(G.Physics->GetCore(), V->GetId(), 2); G.Run(8); CHECK(Flat == 2 && Times == 1 && V->GetDamage().FlatTires.Num() == 1 && V->GetDamage().FlatTires[0] == 2, "wheel %d, %d times", Flat, Times);
}

void Importing() {
  Part = "importing";
  auto* F = NewObject<UShuntVehicleFileFactory>(nullptr); FFeedbackContext Warn; FString Json; const FString Path = FPaths::Combine(FString(GPluginDir.c_str()), u"Vehicles", u"coupe.json");
  FFileHelper::LoadFileToString(Json, *Path); UFactory::CurrentFilename = Path; CHECK(F->FactoryCanImport(Path), "cannot import");
  const TCHAR* Text = *Json; auto* File = Cast<UShuntVehicleFile>(F->FactoryCreateText(UShuntVehicleFile::StaticClass(), nullptr, FName(u"Coupe"), RF_NoFlags, nullptr, u"json", Text, Text + Json.Len(), &Warn));
  CHECK(File && File->Json == Json, "%s", Warn.Last.c_str()); TArray<FString> Paths; CHECK(F->CanReimport(File, Paths) && Paths.Num() == 1 && F->Reimport(File) == EReimportResult::Succeeded, "reimport");
  FString Bad(u"{ \"format\": \"shunt-vehicle/1\", \"mass\": -5 }"); Text = *Bad; CHECK(!F->FactoryCreateText(UShuntVehicleFile::StaticClass(), nullptr, FName(u"Bad"), RF_NoFlags, nullptr, u"json", Text, Text + Bad.Len(), &Warn) && Warn.Last.find("mass") != std::string::npos, "%s", Warn.Last.c_str());
  FGame G; G.Block({ 0, 0, -50 }, { 100000, 100000, 100 }); G.Play(); auto* V = G.Car(FTransform(), u"", [&](AActor*, UShuntVehicleComponent* C) { C->VehicleFile = File; }); CHECK(V->GetId() >= 0, "a vehicle from the asset");
}
}  // namespace

template <> UStaticMesh* LoadObject<UStaticMesh>(UObject*, const TCHAR*) { return Cube(); }
template <> UMaterialInterface* LoadObject<UMaterialInterface>(UObject*, const TCHAR*) { return NewObject<UMaterialInterface>(nullptr); }

int main(int Count, char** Args) {
  GPluginDir = Count > 1 ? Args[1] : ".";
  void (*const Parts[])() = { Driving, Crash, Pushing, Ground, OwnMesh, Trailers, SoftGround, Tires, Sample, Importing };
  for (void (*Run)() : Parts) { const int Before = Failures; Run(); printf("%s %s\n", Failures == Before ? "ok  " : "FAIL", Part); fflush(stdout); }
  return Failures > 0;
}
