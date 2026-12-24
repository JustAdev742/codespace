// A level patch of soft ground whose surface sinks where wheels have been: a mud pit, a beach, a snow field.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "ShuntTypes.h"
#include "ShuntSoftGround.generated.h"

class UBoxComponent;
class UMaterialInterface;
class UProceduralMeshComponent;

/**
 * Its origin is the middle of its top. It brings its collision and its mesh, sixteen squares per metre, and must not be turned or scaled.
 * Leave an opening for it in the ground around, or its ruts are hidden below that.
 */
UCLASS()
class SHUNT_API AShuntSoftGround : public AActor
{
	GENERATED_BODY()

public:
	AShuntSoftGround();
	virtual void OnConstruction(const FTransform& Transform) override;
	virtual void Tick(float DeltaTime) override;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ExposeOnSpawn = "true")) EShuntSurface Surface = EShuntSurface::Mud;
	/** Along x and y [cm]. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ExposeOnSpawn = "true", ClampMin = "100")) FVector2D Size = FVector2D(2000, 2000);
	/** Plain brown when it is empty. Textures repeat every metre. The second UV set holds how deep the ground was pressed there [cm], for materials that show wet ruts. */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Shunt", meta = (ExposeOnSpawn = "true")) TObjectPtr<UMaterialInterface> Material;

	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Shunt") TObjectPtr<UBoxComponent> Box;
	UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Category = "Shunt") TObjectPtr<UProceduralMeshComponent> Mesh;

protected:
	virtual void BeginPlay() override;

private:
	/** A part of the mesh that is sent to the graphics card by itself: its first corner and its number of squares. */
	struct FPiece { int32 X = 0, Y = 0, CountX = 0, CountY = 0; };

	void Build(double Cell, int32 MostSquares);
	void Shape(int32 Section, bool bNew);
	bool HasChanged(const FPiece& Piece) const;
	float Deep(int32 X, int32 Y) const;

	TArray<FPiece> Pieces;
	TArray<float> Cells, Now, Drawn;      // as read; at the corners of the mesh, now and as it was drawn last [cm]
	int32 CountX = 0, CountY = 0, Seen = -1;
	FVector2D Step = FVector2D::ZeroVector;
};
