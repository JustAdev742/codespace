#include "ShuntVehicleFileFactory.h"
#include "ShuntTypes.h"
#include "shunt/shunt.h"

#include "EditorFramework/AssetImportData.h"
#include "Misc/FeedbackContext.h"
#include "Misc/FileHelper.h"
#include "UObject/Package.h"

namespace
{
	// Reads the file the way the game will, so that mistakes show up here, with the name of the field.
	FString ProblemsOf(const FString& Json)
	{
		sh_world* World = sh_world_create(nullptr);
		const FTCHARToUTF8 Text(*Json);
		TArray<char> Errors;
		Errors.SetNumZeroed(4096);
		sh_vehicle_type* Type = sh_vehicle_type_create(World, Text.Get(), size_t(Text.Length()), Errors.GetData(), size_t(Errors.Num()));
		if (Type)
		{
			sh_vehicle_type_destroy(World, Type);
		}
		sh_world_destroy(World);
		return FString(UTF8_TO_TCHAR(Errors.GetData()));
	}
}

UShuntVehicleFileFactory::UShuntVehicleFileFactory()
{
	SupportedClass = UShuntVehicleFile::StaticClass();
	bCreateNew = false;
	bEditorImport = true;
	bText = true;
	Formats.Add(TEXT("json;Shunt vehicle file"));
	ImportPriority = DefaultImportPriority + 1;      // data tables read .json as well
}

bool UShuntVehicleFileFactory::FactoryCanImport(const FString& Filename)
{
	FString Json;
	return FFileHelper::LoadFileToString(Json, *Filename) && Json.Contains(TEXT("shunt-vehicle/"));
}

UObject* UShuntVehicleFileFactory::FactoryCreateText(UClass* InClass, UObject* InParent, FName InName, EObjectFlags Flags, UObject* Context, const TCHAR* Type, const TCHAR*& Buffer, const TCHAR* BufferEnd, FFeedbackContext* Warn)
{
	const FString Json = FString::ConstructFromPtrSize(Buffer, int32(BufferEnd - Buffer));
	const FString Problems = ProblemsOf(Json);
	if (!Problems.IsEmpty())
	{
		Warn->Logf(ELogVerbosity::Error, TEXT("%s:\n%s"), *GetCurrentFilename(), *Problems);
		return nullptr;
	}
	UShuntVehicleFile* File = NewObject<UShuntVehicleFile>(InParent, InClass, InName, Flags);
	File->Json = Json;
	File->SourceFile = UAssetImportData::SanitizeImportFilename(GetCurrentFilename(), File->GetPackage());
	return File;
}

bool UShuntVehicleFileFactory::CanReimport(UObject* Object, TArray<FString>& OutFilenames)
{
	const UShuntVehicleFile* File = Cast<UShuntVehicleFile>(Object);
	if (!File || File->SourceFile.IsEmpty())
	{
		return false;
	}
	OutFilenames.Add(UAssetImportData::ResolveImportFilename(File->SourceFile, File->GetPackage()));
	return true;
}

void UShuntVehicleFileFactory::SetReimportPaths(UObject* Object, const TArray<FString>& NewReimportPaths)
{
	if (UShuntVehicleFile* File = Cast<UShuntVehicleFile>(Object))
	{
		File->SourceFile = NewReimportPaths.Num() > 0 ? UAssetImportData::SanitizeImportFilename(NewReimportPaths[0], File->GetPackage()) : FString();
	}
}

EReimportResult::Type UShuntVehicleFileFactory::Reimport(UObject* Object)
{
	TArray<FString> Paths;
	FString Json;
	if (!CanReimport(Object, Paths) || !FFileHelper::LoadFileToString(Json, *Paths[0]) || !ProblemsOf(Json).IsEmpty())
	{
		return EReimportResult::Failed;
	}
	UShuntVehicleFile* File = CastChecked<UShuntVehicleFile>(Object);
	File->Modify();
	File->Json = Json;
	File->MarkPackageDirty();
	return EReimportResult::Succeeded;
}
