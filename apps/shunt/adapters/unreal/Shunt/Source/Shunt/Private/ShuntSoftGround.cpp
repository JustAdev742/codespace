#include "ShuntSoftGround.h"
#include "ShuntWorldSubsystem.h"

#include "Components/BoxComponent.h"
#include "Engine/World.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "ProceduralMeshComponent.h"
#include "UObject/ConstructorHelpers.h"

AShuntSoftGround::AShuntSoftGround()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PostPhysics;      // after the vehicles
	Box = CreateDefaultSubobject<UBoxComponent>(TEXT("Box"));
	Box->SetCollisionProfileName(TEXT("BlockAll"));
	Box->SetMobility(EComponentMobility::Static);
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	RootComponent->SetMobility(EComponentMobility::Static);
	Box->SetupAttachment(RootComponent);
	Box->SetRelativeLocation(FVector(0, 0, -50));
	Mesh = CreateDefaultSubobject<UProceduralMeshComponent>(TEXT("Mesh"));
	Mesh->SetupAttachment(RootComponent);
	Mesh->SetCollisionEnabled(ECollisionEnabled::NoCollision);
}

void AShuntSoftGround::OnConstruction(const FTransform& Transform)
{
	Super::OnConstruction(Transform);
	Size.X = FMath::Max(Size.X, 100.0);
	Size.Y = FMath::Max(Size.Y, 100.0);
	Box->SetBoxExtent(FVector(Size.X / 2, Size.Y / 2, 50));
	const FString Name = StaticEnum<EShuntSurface>()->GetNameStringByValue(int64(Surface));
	Box->ComponentTags.Reset();
	Box->ComponentTags.Add(FName(*(FString(TEXT("Shunt.")) + *Name)));
	// A single square is enough to look at in the editor, and does not blow up the level's file.
	Build(FMath::Max(Size.X, Size.Y), 1);
}

void AShuntSoftGround::BeginPlay()
{
	Super::BeginPlay();
	Build(100.0 / UShuntWorldSubsystem::RutCellsPerMetre, 64);
	if (UShuntWorldSubsystem* Physics = GetWorld()->GetSubsystem<UShuntWorldSubsystem>())
	{
		Physics->AddGround(Box);      // only does something if this was spawned while the game runs
	}
}

void AShuntSoftGround::Build(double Cell, int32 MostSquares)
{
	CountX = FMath::CeilToInt32(Size.X / Cell);
	CountY = FMath::CeilToInt32(Size.Y / Cell);
	Step = FVector2D(Size.X / CountX, Size.Y / CountY);
	Now.Init(0.f, (CountX + 1) * (CountY + 1));
	Drawn = Now;
	Seen = -1;
	Pieces.Reset();
	Mesh->ClearAllMeshSections();
	UMaterialInterface* Look = Material;
	if (!Look)
	{
		UMaterialInstanceDynamic* Plain = UMaterialInstanceDynamic::Create(LoadObject<UMaterialInterface>(nullptr, TEXT("/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial")), this);
		Plain->SetVectorParameterValue(TEXT("Color"), FLinearColor(0.10f, 0.06f, 0.03f));
		Look = Plain;
	}
	for (int32 Y = 0; Y < CountY; Y += MostSquares)
	{
		for (int32 X = 0; X < CountX; X += MostSquares)
		{
			FPiece Piece;
			Piece.X = X;
			Piece.Y = Y;
			Piece.CountX = FMath::Min(MostSquares, CountX - X);
			Piece.CountY = FMath::Min(MostSquares, CountY - Y);
			const int32 Section = Pieces.Add(Piece);
			Shape(Section, true);
			Mesh->SetMaterial(Section, Look);
		}
	}
}

float AShuntSoftGround::Deep(int32 X, int32 Y) const
{
	return Now[FMath::Clamp(Y, 0, CountY) * (CountX + 1) + FMath::Clamp(X, 0, CountX)];
}

void AShuntSoftGround::Shape(int32 Section, bool bNew)
{
	const FPiece Piece = Pieces[Section];
	const int32 Row = Piece.CountX + 1, Count = Row * (Piece.CountY + 1);
	TArray<FVector> Vertices, Normals;
	TArray<FVector2D> UVs, Depths;
	Vertices.Reserve(Count);
	Normals.Reserve(Count);
	UVs.Reserve(Count);
	Depths.Reserve(Count);
	for (int32 Y = Piece.Y; Y <= Piece.Y + Piece.CountY; ++Y)
	{
		for (int32 X = Piece.X; X <= Piece.X + Piece.CountX; ++X)
		{
			const float Depth = Deep(X, Y);
			Vertices.Add(FVector(X * Step.X - Size.X / 2, Y * Step.Y - Size.Y / 2, -Depth));
			Normals.Add(FVector((Deep(X + 1, Y) - Deep(X - 1, Y)) / (2 * Step.X), (Deep(X, Y + 1) - Deep(X, Y - 1)) / (2 * Step.Y), 1).GetSafeNormal());
			UVs.Add(FVector2D(X * Step.X / 100, Y * Step.Y / 100));
			Depths.Add(FVector2D(Depth, 0));
		}
	}
	const TArray<FVector2D> None;
	if (!bNew)
	{
		Mesh->UpdateMeshSection(Section, Vertices, Normals, UVs, Depths, None, None, TArray<FColor>(), TArray<FProcMeshTangent>());
		return;
	}
	TArray<int32> Indices;
	Indices.Reserve(6 * Piece.CountX * Piece.CountY);
	for (int32 Y = 0; Y < Piece.CountY; ++Y)
	{
		for (int32 X = 0; X < Piece.CountX; ++X)
		{
			const int32 A = Y * Row + X;
			for (const int32 Corner : { A, A + Row + 1, A + 1, A, A + Row, A + Row + 1 })
			{
				Indices.Add(Corner);
			}
		}
	}
	Mesh->CreateMeshSection(Section, Vertices, Indices, Normals, UVs, Depths, None, None, TArray<FColor>(), TArray<FProcMeshTangent>(), false);
}

// With one corner more all round, because normals look at their neighbours.
bool AShuntSoftGround::HasChanged(const FPiece& Piece) const
{
	const int32 First = FMath::Max(Piece.X - 1, 0), Count = FMath::Min(Piece.X + Piece.CountX + 1, CountX) - First + 1;
	for (int32 Y = FMath::Max(Piece.Y - 1, 0); Y <= FMath::Min(Piece.Y + Piece.CountY + 1, CountY); ++Y)
	{
		const int32 At = Y * (CountX + 1) + First;
		if (FMemory::Memcmp(&Now[At], &Drawn[At], sizeof(float) * Count) != 0)
		{
			return true;
		}
	}
	return false;
}

void AShuntSoftGround::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	const UShuntWorldSubsystem* Physics = GetWorld()->GetSubsystem<UShuntWorldSubsystem>();
	if (!Physics || Physics->GetRutVersion() == Seen)
	{
		return;
	}
	Seen = Physics->GetRutVersion();

	// The corners of the mesh lie anywhere between the cells of the ground: read one more cell all round, and blend.
	constexpr double PerCentimetre = UShuntWorldSubsystem::RutCellsPerMetre / 100.0;
	const FVector Corner = GetActorLocation() - FVector(Size.X / 2, Size.Y / 2, 0);
	const int32 X0 = FMath::FloorToInt32(Corner.X * PerCentimetre - 0.5), Y0 = FMath::FloorToInt32(Corner.Y * PerCentimetre - 0.5), Wide = CountX + 3, High = CountY + 3;
	Physics->ReadRuts(X0, Y0, Wide, High, Cells);
	for (int32 Y = 1; Y < CountY; ++Y)      // the rim stays level, to meet the ground around
	{
		for (int32 X = 1; X < CountX; ++X)
		{
			double U = (Corner.X + X * Step.X) * PerCentimetre - 0.5 - X0, V = (Corner.Y + Y * Step.Y) * PerCentimetre - 0.5 - Y0;
			const int32 A = FMath::Clamp(int32(U), 0, Wide - 2), B = FMath::Clamp(int32(V), 0, High - 2), At = B * Wide + A;
			U -= A;
			V -= B;
			Now[Y * (CountX + 1) + X] = float((Cells[At] * (1 - U) + Cells[At + 1] * U) * (1 - V) + (Cells[At + Wide] * (1 - U) + Cells[At + Wide + 1] * U) * V);
		}
	}
	for (int32 Section = 0; Section < Pieces.Num(); ++Section)
	{
		if (HasChanged(Pieces[Section]))
		{
			Shape(Section, false);
		}
	}
	Drawn = Now;
}
