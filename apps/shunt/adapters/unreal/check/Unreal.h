// Stand-ins for the parts of Unreal Engine that the plugin uses, just functional enough to run it: written from Epic's public API reference
// for 5.9 (https://dev.epicgames.com/documentation/en-us/unreal-engine/API), not from engine source. They show that the plugin's calls fit
// the documented signatures and that its axes, units, triangles and pushes are right. They do not replace a build in the engine.
#pragma once

#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <type_traits>
#include <vector>

// ---- basics
typedef uint8_t uint8; typedef uint16_t uint16; typedef uint32_t uint32; typedef int32_t int32; typedef int64_t int64; typedef uint64_t uint64; typedef char16_t TCHAR; typedef char ANSICHAR;
#define TEXT(s) u##s
#define SHUNT_API
#define SHUNTCORE_API
#define UE_ARRAY_COUNT(a) (sizeof(a) / sizeof((a)[0]))
#define UE_DOUBLE_PI (3.141592653589793238462643383279502884197169399)
#define THIRD_PARTY_INCLUDES_START
#define THIRD_PARTY_INCLUDES_END
#define WITH_EDITORONLY_DATA 1
#define UPROPERTY(...)
#define UFUNCTION(...)
#define UENUM(...)
#define UMETA(...)
#define UCLASS(...)
#define USTRUCT(...)
#define JOIN2(a, b) a##b
#define JOIN(a, b) JOIN2(a, b)
#define GENERATED_BODY(...) JOIN(GENERATED_BODY_, __LINE__)
#define IMPLEMENT_MODULE(Class, Name)
#define DEFINE_LOG_CATEGORY_STATIC(Name, Default, All) static const char* const Name = #Name;
enum { INDEX_NONE = -1 };
template <class T> void Swap(T& A, T& B) { std::swap(A, B); }
template <class T> std::remove_reference_t<T>&& MoveTemp(T&& V) { return std::move(V); }

struct FMemory {
	static void* Malloc(size_t Size, uint32 Align = 0) { Align = std::max<uint32>(Align, 16); return std::aligned_alloc(Align, (std::max<size_t>(Size, 1) + Align - 1) / Align * Align); }
	static void Free(void* P) { std::free(P); }
	static void Memcpy(void* To, const void* From, size_t Size) { std::memcpy(To, From, Size); }
	static int32 Memcmp(const void* A, const void* B, size_t Size) { return std::memcmp(A, B, Size); }
};
struct FPlatformTime { static double Seconds() { return double(clock()) / CLOCKS_PER_SEC; } };

inline std::string Narrow(const TCHAR* S) { std::string Out; for (; *S; ++S) { if (*S < 0x80) Out += char(*S); else if (*S < 0x800) { Out += char(0xC0 | *S >> 6); Out += char(0x80 | (*S & 63)); } else { Out += char(0xE0 | *S >> 12); Out += char(0x80 | (*S >> 6 & 63)); Out += char(0x80 | (*S & 63)); } } return Out; }
inline std::u16string Widen(const char* S) { std::u16string Out; for (const unsigned char* P = (const unsigned char*)S; *P;) { if (*P < 0x80) Out += char16_t(*P++); else if (*P < 0xE0) { Out += char16_t((P[0] & 31) << 6 | (P[1] & 63)); P += 2; } else { Out += char16_t((P[0] & 15) << 12 | (P[1] & 63) << 6 | (P[2] & 63)); P += 3; } } return Out; }
namespace ESearchCase { enum Type { CaseSensitive, IgnoreCase }; }
class FString {
public:
	std::u16string S;
	FString() {}
	FString(const TCHAR* T) : S(T) {}
	FString(const char* T) : S(Widen(T)) {}
	static FString ConstructFromPtrSize(const TCHAR* T, int32 Count) { FString R; R.S.assign(T, size_t(Count)); return R; }
	const TCHAR* operator*() const { return S.c_str(); }
	bool IsEmpty() const { return S.empty(); }
	int32 Len() const { return int32(S.size()); }
	bool Contains(const TCHAR* T) const { return S.find(T) != std::u16string::npos; }
	bool operator==(const FString& O) const { return S == O.S; }
	FString operator+(const TCHAR* T) const { FString R = *this; R.S += T; return R; }
	bool RemoveFromStart(const TCHAR* T) { std::u16string P = T; if (S.compare(0, P.size(), P) != 0) return false; S.erase(0, P.size()); return true; }
	bool Equals(const FString& O, ESearchCase::Type Case = ESearchCase::CaseSensitive) const { std::string A = Narrow(**this), B = Narrow(*O); if (Case == ESearchCase::IgnoreCase) for (std::string* T : { &A, &B }) for (char& C : *T) C = char(tolower(C)); return A == B; }
	template <class... T> static FString Printf(const TCHAR* Format, T... Args) { char Out[4096]; std::snprintf(Out, sizeof Out, Narrow(Format).c_str(), Plain(Args)...); return FString(Out); }
	static const char* Plain(const TCHAR* T) { static thread_local std::string Ring[8]; static thread_local int Next; return (Ring[Next++ % 8] = Narrow(T)).c_str(); }
	template <class T> requires std::is_arithmetic_v<T> static T Plain(T V) { return V; }
};
inline std::vector<std::string> GLog;      // errors and warnings, for the checks to look at
#define UE_LOG(Category, Verbosity, Format, ...) do { (void)Category; GLog.push_back(std::string(#Verbosity ": ") + Narrow(*FString::Printf(Format, ##__VA_ARGS__))); } while (0)
class FName { public: std::string S; FName() {} FName(const TCHAR* T) : S(Narrow(T)) {} FString ToString() const { return FString(S.c_str()); } bool operator==(const FName& O) const { return S == O.S; } bool operator<(const FName& O) const { return S < O.S; } };
inline const FName NAME_None;
struct FTCHARToUTF8 { std::string S; explicit FTCHARToUTF8(const TCHAR* T) : S(Narrow(T)) {} const char* Get() const { return S.c_str(); } int32 Length() const { return int32(S.size()); } };
#define UTF8_TO_TCHAR(P) (*FString((const char*)(P)))
struct FCStringAnsi { static int32 Strcmp(const char* A, const char* B) { return std::strcmp(A, B); } };

template <class T, class A = void> class TArray {
public:
	std::vector<T> V;
	TArray() {}
	TArray(std::initializer_list<T> L) : V(L) {}
	template <class U> requires (!std::is_same_v<T, U>) explicit TArray(const TArray<U>& O) { for (const U& E : O.V) V.push_back(T(E)); }
	int32 Num() const { return int32(V.size()); }
	T* GetData() { return V.data(); } const T* GetData() const { return V.data(); }
	T& operator[](int32 I) { assert(I >= 0 && I < Num()); return V[size_t(I)]; } const T& operator[](int32 I) const { assert(I >= 0 && I < Num()); return V[size_t(I)]; }
	int32 Add(const T& E) { V.push_back(E); return Num() - 1; } int32 Add(T&& E) { V.push_back(std::move(E)); return Num() - 1; }
	int32 AddDefaulted() { V.emplace_back(); return Num() - 1; }
	int32 AddUnique(const T& E) { for (int32 I = 0; I < Num(); ++I) if (V[size_t(I)] == E) return I; return Add(E); }
	void Append(const T* P, int32 N) { V.insert(V.end(), P, P + N); }
	void Init(const T& E, int32 N) { V.assign(size_t(N), E); }
	void SetNum(int32 N) { V.resize(size_t(N)); } void SetNumZeroed(int32 N) { V.resize(size_t(N)); } void SetNumUninitialized(int32 N) { V.resize(size_t(N)); }
	void Reset() { V.clear(); } void Reserve(int32 N) { V.reserve(size_t(N)); }
	bool IsValidIndex(int32 I) const { return I >= 0 && I < Num(); }
	void RemoveAtSwap(int32 I) { std::swap(V[size_t(I)], V.back()); V.pop_back(); }
	int32 Remove(const T& E) { const size_t N = V.size(); std::erase(V, E); return int32(N - V.size()); }
	template <class F> T* FindByPredicate(F Test) { for (T& E : V) if (Test(E)) return &E; return nullptr; }
	auto begin() { return V.begin(); } auto end() { return V.end(); } auto begin() const { return V.begin(); } auto end() const { return V.end(); }
};
template <class T> class TSet { public: std::vector<T> V; bool Contains(const T& E) const { for (const T& X : V) if (X == E) return true; return false; } void Add(const T& E) { if (!Contains(E)) V.push_back(E); } int32 Num() const { return int32(V.size()); } };
template <class T> using TInlineComponentArrayBase = TArray<T>;
template <class K, class T> struct TPair { K Key; T Value; };
template <class K, class T> class TMap {
public:
	std::vector<TPair<K, T>> V;
	T* Find(const K& Key) { for (auto& P : V) if (P.Key == Key) return &P.Value; return nullptr; }
	const T* Find(const K& Key) const { return const_cast<TMap*>(this)->Find(Key); }
	bool Contains(const K& Key) const { return Find(Key) != nullptr; }
	T& Add(const K& Key, const T& Value) { if (T* Old = Find(Key)) return *Old = Value; V.push_back({ Key, Value }); return V.back().Value; }
	bool RemoveAndCopyValue(const K& Key, T& Out) { for (size_t I = 0; I < V.size(); ++I) if (V[I].Key == Key) { Out = V[I].Value; V.erase(V.begin() + long(I)); return true; } return false; }
	int32 Num() const { return int32(V.size()); }
	auto begin() const { return V.begin(); } auto end() const { return V.end(); }
	struct TIterator { TMap& M; size_t I = 0; bool Gone = false; explicit operator bool() const { return I < M.V.size(); } TIterator& operator++() { if (!Gone) ++I; Gone = false; return *this; } const K& Key() const { return M.V[I].Key; } T& Value() const { return M.V[I].Value; } void RemoveCurrent() { M.V.erase(M.V.begin() + long(I)); Gone = true; } };
	TIterator CreateIterator() { return { *this }; }
};
template <class T> struct TObjectPtr { T* P = nullptr; TObjectPtr() {} TObjectPtr(T* Q) : P(Q) {} template <class U> requires std::is_convertible_v<U*, T*> TObjectPtr(const TObjectPtr<U>& O) : P(O.P) {} operator T*() const { return P; } T* operator->() const { return P; } T& operator*() const { return *P; } };
template <class T> class TOptional { std::optional<T> O; public: TOptional() {} TOptional(T V) : O(V) {} bool IsSet() const { return O.has_value(); } T GetValue() const { return *O; } };
template <class T> using TSharedPtr = std::shared_ptr<T>;
template <class T> struct TEnumAsByte { uint8 B = 0; TEnumAsByte() {} TEnumAsByte(T V) : B(uint8(V)) {} operator T() const { return T(B); } };
template <class T> class TSubclassOf { public: class UClass* C = nullptr; TSubclassOf() {} TSubclassOf(class UClass* K) : C(K) {} operator class UClass*() const { return C; } };

// ---- maths: left-handed, x forward, y right, z up
struct FVector2D { double X = 0, Y = 0; static const FVector2D ZeroVector; FVector2D() {} FVector2D(double x, double y) : X(x), Y(y) {} explicit FVector2D(const struct FVector2f& V); FVector2D operator+(const FVector2D& O) const { return { X + O.X, Y + O.Y }; } FVector2D operator-(const FVector2D& O) const { return { X - O.X, Y - O.Y }; } };
inline const FVector2D FVector2D::ZeroVector;
struct FVector2f { float X = 0, Y = 0; }; inline FVector2D::FVector2D(const FVector2f& V) : X(V.X), Y(V.Y) {}
struct FVector3f { float X = 0, Y = 0, Z = 0; float operator[](int I) const { return (&X)[I]; } };
struct FVector {
	double X = 0, Y = 0, Z = 0;
	static const FVector ZeroVector, UpVector;
	FVector() {} explicit FVector(double A) : X(A), Y(A), Z(A) {} FVector(double x, double y, double z) : X(x), Y(y), Z(z) {} explicit FVector(const FVector3f& V) : X(V.X), Y(V.Y), Z(V.Z) {}
	double& operator[](int I) { return (&X)[I]; } double operator[](int I) const { return (&X)[I]; }
	FVector operator+(const FVector& O) const { return { X + O.X, Y + O.Y, Z + O.Z }; } FVector operator-(const FVector& O) const { return { X - O.X, Y - O.Y, Z - O.Z }; } FVector operator*(const FVector& O) const { return { X * O.X, Y * O.Y, Z * O.Z }; }
	FVector operator*(double S) const { return { X * S, Y * S, Z * S }; } FVector operator/(double S) const { return *this * (1 / S); } FVector operator-() const { return *this * -1; } FVector& operator+=(const FVector& O) { return *this = *this + O; }
	static double DotProduct(const FVector& A, const FVector& B) { return A.X * B.X + A.Y * B.Y + A.Z * B.Z; }
	static FVector CrossProduct(const FVector& A, const FVector& B) { return { A.Y * B.Z - A.Z * B.Y, A.Z * B.X - A.X * B.Z, A.X * B.Y - A.Y * B.X }; }
	static double Dist(const FVector& A, const FVector& B) { return (A - B).Size(); }
	FVector GetSafeNormal() const { const double S = Size(); return S > 1e-8 ? *this / S : FVector(); }
	double Size() const { return std::sqrt(DotProduct(*this, *this)); } FVector GetAbs() const { return { std::fabs(X), std::fabs(Y), std::fabs(Z) }; }
};
inline const FVector FVector::ZeroVector, FVector::UpVector(0, 0, 1);
inline FVector operator*(double S, const FVector& V) { return V * S; }
struct FRotator { double Pitch = 0, Yaw = 0, Roll = 0; static const FRotator ZeroRotator; FRotator() {} FRotator(double P, double Y, double R) : Pitch(P), Yaw(Y), Roll(R) {} explicit FRotator(const struct FQuat& Q); };
inline const FRotator FRotator::ZeroRotator;
struct FQuat {
	double X = 0, Y = 0, Z = 0, W = 1; static const FQuat Identity;
	FQuat() {} FQuat(double x, double y, double z, double w) : X(x), Y(y), Z(z), W(w) {}
	explicit FQuat(const FRotator& R) { const double D = UE_DOUBLE_PI / 360, SP = std::sin(R.Pitch * D), CP = std::cos(R.Pitch * D), SY = std::sin(R.Yaw * D), CY = std::cos(R.Yaw * D), SR = std::sin(R.Roll * D), CR = std::cos(R.Roll * D); X = CR * SP * SY - SR * CP * CY; Y = -CR * SP * CY - SR * CP * SY; Z = CR * CP * SY - SR * SP * CY; W = CR * CP * CY + SR * SP * SY; }
	FQuat operator*(const FQuat& B) const { const FQuat& A = *this; return { A.W * B.X + A.X * B.W + A.Y * B.Z - A.Z * B.Y, A.W * B.Y - A.X * B.Z + A.Y * B.W + A.Z * B.X, A.W * B.Z + A.X * B.Y - A.Y * B.X + A.Z * B.W, A.W * B.W - A.X * B.X - A.Y * B.Y - A.Z * B.Z }; }
	FQuat Inverse() const { return { -X, -Y, -Z, W }; }
	FVector RotateVector(const FVector& V) const { const FVector Q(X, Y, Z), T = 2.0 * FVector::CrossProduct(Q, V); return V + W * T + FVector::CrossProduct(Q, T); }
	FVector GetForwardVector() const { return RotateVector({ 1, 0, 0 }); } FVector GetRightVector() const { return RotateVector({ 0, 1, 0 }); } FVector GetUpVector() const { return RotateVector({ 0, 0, 1 }); }
};
inline const FQuat FQuat::Identity;
class FTransform {
	FQuat R; FVector T, S = FVector(1, 1, 1);
public:
	static const FTransform Identity;
	FTransform() {} explicit FTransform(const FVector& P) : T(P) {} FTransform(const FQuat& Q, const FVector& P, const FVector& Scale = FVector(1, 1, 1)) : R(Q), T(P), S(Scale) {} FTransform(const FRotator& Q, const FVector& P, const FVector& Scale = FVector(1, 1, 1)) : R(Q), T(P), S(Scale) {}
	FQuat GetRotation() const { return R; } FVector GetLocation() const { return T; } FVector GetTranslation() const { return T; } FVector GetScale3D() const { return S; }
	FVector TransformPosition(const FVector& P) const { return R.RotateVector(S * P) + T; } FVector TransformVector(const FVector& V) const { return R.RotateVector(S * V); } FVector TransformVectorNoScale(const FVector& V) const { return R.RotateVector(V); }
	FTransform operator*(const FTransform& B) const { return FTransform(B.R * R, B.R.RotateVector(B.S * T) + B.T, S * B.S); }      // first this, then B
	FTransform Inverse() const { const FVector I(1 / S.X, 1 / S.Y, 1 / S.Z); const FQuat Q = R.Inverse(); return FTransform(Q, Q.RotateVector(I * -T), I); }
	FTransform GetRelativeTransform(const FTransform& O) const { const FQuat Q = O.R.Inverse(); const FVector I(1 / O.S.X, 1 / O.S.Y, 1 / O.S.Z); return FTransform(Q * R, Q.RotateVector(T - O.T) * I, S * I); }
	double GetDeterminant() const { return S.X * S.Y * S.Z; }
};
inline const FTransform FTransform::Identity;
struct FMath {
	template <class T> static T Abs(T V) { return V < 0 ? -V : V; } template <class T> static T Max(T A, T B) { return A > B ? A : B; } template <class T> static T Min(T A, T B) { return A < B ? A : B; }
	template <class T> static T Clamp(T V, T A, T B) { return V < A ? A : V > B ? B : V; } template <class T> static T Sign(T V) { return V > 0 ? T(1) : V < 0 ? T(-1) : T(0); }
	static double Sin(double A) { return std::sin(A); } static double Cos(double A) { return std::cos(A); } static int32 RoundToInt32(double V) { return int32(std::floor(V + 0.5)); }
	static int32 CeilToInt32(double V) { return int32(std::ceil(V)); } static int32 FloorToInt32(double V) { return int32(std::floor(V)); }
};
struct FLinearColor { float R, G, B, A = 1; FLinearColor() : R(0), G(0), B(0) {} FLinearColor(float r, float g, float b, float a = 1) : R(r), G(g), B(b), A(a) {} };
struct FColor { uint8 B, G, R, A; };
struct FBox { FVector Min, Max; };
struct FBoxSphereBounds { FVector Origin, BoxExtent; double SphereRadius = 0; FBox GetBox() const { return { Origin - BoxExtent, Origin + BoxExtent }; } };

// ---- objects
class UObject;
class UClass { public: std::string Name; std::function<UObject*()> Make; };
class UPackage;
enum EObjectFlags { RF_NoFlags };
class UObject {
public:
	UObject* Outer = nullptr; std::string Name;
	virtual ~UObject() {}
	UObject* GetOuter() const { return Outer; }
	virtual class UWorld* GetWorld() const { return Outer ? Outer->GetWorld() : nullptr; }
	FString GetName() const { return FString(Name.c_str()); } FString GetPathName() const { return FString(((Outer ? Outer->Name + "." : std::string()) + Name).c_str()); }
	UPackage* GetPackage() const { return nullptr; } bool MarkPackageDirty() { return true; } bool Modify() { return true; }
	static inline std::vector<std::unique_ptr<UObject>> All;      // nothing is collected
	static inline UObject* Building = nullptr;                     // whose constructor is running
	template <class T> T* CreateDefaultSubobject(const TCHAR* Title);
};
class UPackage : public UObject {};
template <class T> T* Cast(UObject* O) { return dynamic_cast<T*>(O); } template <class T> const T* Cast(const UObject* O) { return dynamic_cast<const T*>(O); }
template <class T, class U> T* Cast(const TObjectPtr<U>& O) { return dynamic_cast<T*>(O.P); }
template <class T> T* CastChecked(UObject* O) { T* R = dynamic_cast<T*>(O); assert(R); return R; }
template <class T> T* NewObject(UObject* Outer, FName Name = FName(), EObjectFlags = RF_NoFlags) { T* O = new T(); O->Outer = Outer; O->Name = Name.S; UObject::All.emplace_back(O); return O; }
template <class T> T* NewObject(UObject* Outer, UClass* Class, FName Name, EObjectFlags Flags) { return NewObject<T>(Outer, Name, Flags); }
template <class T> T* UObject::CreateDefaultSubobject(const TCHAR* Title) { return NewObject<T>(this, FName(Title)); }
inline FName MakeUniqueObjectName(UObject*, UClass* Class, FName Base) { static int Count; Base.S += "_" + std::to_string(Count++); return Base; }
template <class T> struct TWeakObjectPtr { T* P = nullptr; TWeakObjectPtr() {} TWeakObjectPtr(T* Q) : P(Q) {} T* Get() const { return P; } bool IsValid() const { return P != nullptr; } bool operator==(const TWeakObjectPtr& O) const { return P == O.P; } bool operator==(const T* O) const { return P == O; } };
template <class T> T* LoadObject(UObject*, const TCHAR* Path);
template <class T> const T* GetDefault() { static const T Default; return &Default; }
class UEnum { public: std::vector<std::string> Names; FString GetNameStringByValue(int64 V) const { return FString(Names[size_t(V)].c_str()); } int64 GetValueByNameString(const FString& N) const { const std::string S = Narrow(*N); for (size_t I = 0; I < Names.size(); ++I) if (Names[I] == S) return int64(I); return INDEX_NONE; } };
template <class T> const UEnum* StaticEnum();
#define NATIVE_CLASS(Class, Parent) public: typedef Parent Super; static UClass* StaticClass() { static UClass C{ #Class, [] { return static_cast<UObject*>(new Class()); } }; return &C; }
namespace ConstructorHelpers { template <class T> struct FObjectFinder { T* Object; explicit FObjectFinder(const TCHAR* Path) : Object(LoadObject<T>(nullptr, Path)) {} }; }
class UDataAsset : public UObject {};
class UDeveloperSettings : public UObject { public: virtual FName GetCategoryName() const { return FName(); } };
struct FDefaultModuleImpl {};

// ---- delegates
struct FDelegateHandle { int Id = 0; };
template <class... A> struct TMulticast {
	std::vector<std::pair<int, std::function<void(A...)>>> List; int Next = 1;
	template <class T> FDelegateHandle AddUObject(T* O, void (T::*F)(A...)) { List.push_back({ Next, [O, F](A... Args) { (O->*F)(Args...); } }); return { Next++ }; }
	FDelegateHandle Add(std::function<void(A...)> F) { List.push_back({ Next, F }); return { Next++ }; }
	bool Remove(FDelegateHandle H) { return std::erase_if(List, [H](const auto& E) { return E.first == H.Id; }) > 0; }
	void Broadcast(A... Args) { const auto Copy = List; for (const auto& E : Copy) E.second(Args...); }
};
#define DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(Name, T1, N1) typedef TMulticast<T1> Name
#define DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(Name, T1, N1, T2, N2) typedef TMulticast<T1, T2> Name

// ---- ticking
enum ELevelTick { LEVELTICK_TimeOnly, LEVELTICK_ViewportsOnly, LEVELTICK_All, LEVELTICK_PauseTick };
enum ETickingGroup { TG_PrePhysics, TG_StartPhysics, TG_DuringPhysics, TG_EndPhysics, TG_PostPhysics, TG_PostUpdateWork };
namespace ENamedThreads { enum Type { GameThread }; }
struct FGraphEventRef {};
struct FTickFunction {
	ETickingGroup TickGroup = TG_PrePhysics, EndTickGroup = TG_PrePhysics; bool bCanEverTick = false, bStartWithTickEnabled = true;
	virtual ~FTickFunction() {}
	virtual void ExecuteTick(float, ELevelTick, ENamedThreads::Type, const FGraphEventRef&) {}
	virtual FString DiagnosticMessage() { return FString(); } virtual FName DiagnosticContext(bool) { return FName(); }
	void RegisterTickFunction(class ULevel* Level) { Registered.push_back(this); } void UnRegisterTickFunction() { std::erase(Registered, this); }
	void AddPrerequisite(UObject* Object, FTickFunction& Function) { Before.push_back(&Function); } void RemovePrerequisite(UObject* Object, FTickFunction& Function) { std::erase(Before, &Function); }
	std::vector<FTickFunction*> Before; static inline std::vector<FTickFunction*> Registered;
};
enum class EParallelForFlags { None = 0, ForceSingleThread = 1, Unbalanced = 2 };
template <class F> void ParallelFor(int32 Count, const F& Body, EParallelForFlags = EParallelForFlags::None) { for (int32 I = Count - 1; I >= 0; --I) Body(I); }      // the order must not matter

// ---- collision
enum ECollisionChannel { ECC_WorldStatic, ECC_WorldDynamic, ECC_Pawn, ECC_Visibility, ECC_Camera, ECC_PhysicsBody, ECC_Vehicle, ECC_Destructible, ECC_MAX };
enum ECollisionResponse { ECR_Ignore, ECR_Overlap, ECR_Block };
namespace ECollisionEnabled { enum Type { NoCollision, QueryOnly, PhysicsOnly, QueryAndPhysics }; }
enum EPhysicalSurface { SurfaceType_Default, SurfaceType1, SurfaceType2, SurfaceType3 };
enum ECollisionTraceFlag { CTF_UseDefault, CTF_UseSimpleAndComplex, CTF_UseSimpleAsComplex, CTF_UseComplexAsSimple };
class UPhysicalMaterial : public UObject { public: float Friction = 0.7f; TEnumAsByte<EPhysicalSurface> SurfaceType; };
class UEngine : public UObject { public: TObjectPtr<UPhysicalMaterial> DefaultPhysMaterial = NewObject<UPhysicalMaterial>(nullptr); }; inline UEngine* GEngine = NewObject<UEngine>(nullptr);
struct FBodyInstance { UPhysicalMaterial* Material = nullptr; UPhysicalMaterial* GetSimplePhysicalMaterial() const { return Material ? Material : (UPhysicalMaterial*)GEngine->DefaultPhysMaterial; } };
struct FCollisionObjectQueryParams { uint32 Mask = 0; void AddObjectTypesToQuery(ECollisionChannel C) { Mask |= 1u << C; } };
struct FCollisionQueryParams { const class AActor* Ignored = nullptr; bool bReturnPhysicalMaterial = false; FCollisionQueryParams(FName, bool, const AActor* Actor = nullptr) : Ignored(Actor) {} };
struct FCollisionShape { double Radius; static FCollisionShape MakeSphere(float R) { return { R }; } };
struct FHitResult { TWeakObjectPtr<UPhysicalMaterial> PhysMaterial; };
struct FOverlapResult { class UPrimitiveComponent* Component; UPrimitiveComponent* GetComponent() const { return Component; } };
namespace Chaos {
	typedef FVector FVec3; template <class T> struct TVec3 { T V[3]; T operator[](int I) const { return V[I]; } };
	class FTrimeshIndexBuffer { public: TArray<TVec3<int32>> Large; TArray<TVec3<uint16>> Small; bool RequiresLargeIndices() const { return Large.Num() > 0; } const TArray<TVec3<int32>>& GetLargeIndexBuffer() const { return Large; } const TArray<TVec3<uint16>>& GetSmallIndexBuffer() const { return Small; } };
	class FTriangleMeshImplicitObject {
	public:
		struct FParticles { TArray<FVector3f> X; const FVector3f& GetX(int32 I) const { return X[I]; } } P; FTrimeshIndexBuffer E;
		const FParticles& Particles() const { return P; } const FTrimeshIndexBuffer& Elements() const { return E; }
		FVec3 GetFaceNormal(int32 F) const { const auto At = [&](int C) { return FVector(P.X[E.RequiresLargeIndices() ? E.Large[F][C] : int32(E.Small[F][C])]); }; const FVector N = FVector::CrossProduct(At(1) - At(0), At(2) - At(0)); return N / N.Size(); }
	};
	typedef std::shared_ptr<FTriangleMeshImplicitObject> FTriangleMeshImplicitObjectPtr;
}
struct FKShapeElem { FVector Center; FRotator Rotation; FTransform GetTransform() const { return FTransform(Rotation, Center); } };
struct FKBoxElem : FKShapeElem { float X = 0, Y = 0, Z = 0; }; struct FKSphereElem : FKShapeElem { float Radius = 0; }; struct FKSphylElem : FKShapeElem { float Radius = 0, Length = 0; };
struct FKConvexElem : FKShapeElem { TArray<FVector> VertexData; TArray<int32> Faces; TArray<int32> GetChaosConvexIndices() const { return Faces; } };
struct FKAggregateGeom { TArray<FKSphereElem> SphereElems; TArray<FKBoxElem> BoxElems; TArray<FKSphylElem> SphylElems; TArray<FKConvexElem> ConvexElems; int32 GetElementCount() const { return SphereElems.Num() + BoxElems.Num() + SphylElems.Num() + ConvexElems.Num(); } };
class UBodySetup : public UObject { public: FKAggregateGeom AggGeom; TArray<Chaos::FTriangleMeshImplicitObjectPtr> TriMeshGeometries; TEnumAsByte<ECollisionTraceFlag> Flag; TEnumAsByte<ECollisionTraceFlag> GetCollisionTraceFlag() const { return Flag; } };

// ---- components and actors
namespace EComponentMobility { enum Type { Static, Stationary, Movable }; }
namespace EEndPlayReason { enum Type { Destroyed, LevelTransition, EndPlayInEditor, RemovedFromWorld, Quit }; }
enum class ETeleportType : uint8 { None, TeleportPhysics, ResetPhysics };
struct FAttachmentTransformRules { static const FAttachmentTransformRules SnapToTargetNotIncludingScale; }; inline const FAttachmentTransformRules FAttachmentTransformRules::SnapToTargetNotIncludingScale;
class UActorComponent : public UObject {
	NATIVE_CLASS(UActorComponent, UObject)
	FTickFunction PrimaryComponentTick; TArray<FName> ComponentTags; bool bRegistered = false;
	AActor* GetOwner() const; class UWorld* GetWorld() const override; void RegisterComponent() { bRegistered = true; } bool IsRegistered() const { return bRegistered; } bool ComponentHasTag(FName Tag) const { for (const FName& T : ComponentTags) if (T == Tag) return true; return false; }
	virtual void BeginPlay() {} virtual void EndPlay(const EEndPlayReason::Type Reason) {}
};
class USceneComponent : public UActorComponent {
	NATIVE_CLASS(USceneComponent, UActorComponent)
	USceneComponent* Parent = nullptr; TArray<USceneComponent*> Children; FTransform Relative; TEnumAsByte<EComponentMobility::Type> Mobility = EComponentMobility::Movable; bool bShown = true;
	void SetupAttachment(USceneComponent* P, FName = FName()) { assert(!bRegistered); Attach(P); } bool AttachToComponent(USceneComponent* P, const FAttachmentTransformRules&, FName = FName()) { Attach(P); Relative = FTransform(FQuat::Identity, FVector::ZeroVector, Relative.GetScale3D()); return true; }
	void Attach(USceneComponent* P) { if (Parent) Parent->Children.Remove(this); Parent = P; P->Children.Add(this); }
	FTransform GetComponentTransform() const { return Parent ? Relative * Parent->GetComponentTransform() : Relative; } FVector GetComponentLocation() const { return GetComponentTransform().GetLocation(); } FQuat GetComponentQuat() const { return GetComponentTransform().GetRotation(); } FVector GetComponentScale() const { return GetComponentTransform().GetScale3D(); }
	void SetWorldLocationAndRotation(FVector P, const FQuat& Q, bool = false, FHitResult* = nullptr, ETeleportType = ETeleportType::None) { const FTransform W(Q, P, GetComponentScale()); Relative = Parent ? W.GetRelativeTransform(Parent->GetComponentTransform()) : W; }
	void SetRelativeLocation(FVector P) { Relative = FTransform(Relative.GetRotation(), P, Relative.GetScale3D()); } void SetRelativeRotation(FRotator R) { Relative = FTransform(FQuat(R), Relative.GetLocation(), Relative.GetScale3D()); } void SetRelativeScale3D(FVector S) { Relative = FTransform(Relative.GetRotation(), Relative.GetLocation(), S); }
	void SetRelativeLocationAndRotation(FVector P, FRotator R) { Relative = FTransform(FQuat(R), P, Relative.GetScale3D()); }
	void GetChildrenComponents(bool bAll, TArray<USceneComponent*>& Out) const { for (USceneComponent* C : Children) { Out.Add(C); if (bAll) C->GetChildrenComponents(true, Out); } }
	virtual void SetMobility(EComponentMobility::Type M) { Mobility = M; } void SetVisibility(bool b, bool = false) { bShown = b; }
	virtual FBoxSphereBounds CalcBounds(const FTransform&) const { return {}; } virtual FVector GetComponentVelocity() const { return FVector::ZeroVector; }
};
class UMaterialInterface : public UObject {};
class UMaterialInstanceDynamic : public UMaterialInterface { public: FLinearColor Colour; static UMaterialInstanceDynamic* Create(UMaterialInterface*, UObject* Outer) { return NewObject<UMaterialInstanceDynamic>(Outer); } void SetVectorParameterValue(FName, FLinearColor C) { Colour = C; } };
class UPrimitiveComponent : public USceneComponent {
	NATIVE_CLASS(UPrimitiveComponent, USceneComponent)
	FBoxSphereBounds Bounds; ECollisionEnabled::Type Enabled = ECollisionEnabled::QueryAndPhysics; ECollisionChannel ObjectType = ECC_WorldDynamic; ECollisionResponse Response[ECC_MAX]; std::map<int32, UMaterialInterface*> Material; FBodyInstance Body;
	bool bSimulate = false, bCastShadow = true; float Mass = 100; FVector Velocity, Omega, Impulse, Angular;      // Unreal's physics, as the checks see it
	UPrimitiveComponent() { SetCollisionResponseToAllChannels(ECR_Block); }
	bool IsCollisionEnabled() const { return Enabled != ECollisionEnabled::NoCollision; } void SetCollisionEnabled(ECollisionEnabled::Type T) { Enabled = T; } void SetCollisionObjectType(ECollisionChannel C) { ObjectType = C; }
	void SetCollisionResponseToAllChannels(ECollisionResponse R) { for (ECollisionResponse& X : Response) X = R; } void SetCollisionResponseToChannel(ECollisionChannel C, ECollisionResponse R) { Response[C] = R; } ECollisionResponse GetCollisionResponseToChannel(ECollisionChannel C) const { return Response[C]; }
	virtual void SetCollisionProfileName(FName Name, bool = true) { SetCollisionResponseToAllChannels(ECR_Block); ObjectType = Name.S == "PhysicsActor" ? ECC_PhysicsBody : ECC_WorldStatic; Enabled = ECollisionEnabled::QueryAndPhysics; }
	virtual UBodySetup* GetBodySetup() { return nullptr; } virtual FBodyInstance* GetBodyInstance(FName = FName(), bool = true, int32 = -1) const { return const_cast<FBodyInstance*>(&Body); }
	virtual bool IsSimulatingPhysics(FName = FName()) const { return bSimulate; } virtual void SetSimulatePhysics(bool b) { bSimulate = b; } virtual void SetMassOverrideInKg(FName, float M, bool = true) { Mass = M; } virtual float GetMass() const { return Mass; }
	FVector GetPhysicsLinearVelocity(FName = FName()) const { return Velocity; } FVector GetPhysicsAngularVelocityInRadians(FName = FName()) const { return Omega; } FVector GetCenterOfMass(FName = FName()) const { return GetComponentLocation(); } FVector GetComponentVelocity() const override { return Velocity; }
	virtual void AddImpulseAtLocation(FVector J, FVector Where, FName = FName()) { Impulse += J; Angular += FVector::CrossProduct(Where - GetCenterOfMass(), J); } virtual void AddAngularImpulseInRadians(FVector L, FName = FName(), bool = false) { Angular += L; }
	virtual void SetMaterial(int32 I, UMaterialInterface* M) { Material[I] = M; } virtual UMaterialInterface* GetMaterial(int32 I) const { return Material.count(I) ? Material.at(I) : nullptr; } virtual UMaterialInstanceDynamic* CreateDynamicMaterialInstance(int32 I, UMaterialInterface* = nullptr, FName = FName()) { UMaterialInstanceDynamic* M = NewObject<UMaterialInstanceDynamic>(this); Material[I] = M; return M; }
	virtual bool LineTraceComponent(FHitResult& Hit, const FVector Start, const FVector End, const FCollisionQueryParams&) { Hit.PhysMaterial = Body.Material; return Body.Material != nullptr; } void SetCastShadow(bool b) { bCastShadow = b; }
};
class UBoxComponent : public UPrimitiveComponent { NATIVE_CLASS(UBoxComponent, UPrimitiveComponent) FVector Extent; UBodySetup Setup; void SetBoxExtent(FVector E, bool = true) { Extent = E; FKBoxElem B; B.X = float(2 * E.X); B.Y = float(2 * E.Y); B.Z = float(2 * E.Z); Setup.AggGeom.BoxElems = TArray<FKBoxElem>{ B }; } UBodySetup* GetBodySetup() override { return &Setup; } };

struct FPositionVertexBuffer { std::vector<FVector3f> V; bool bCPU = true; uint32 GetNumVertices() const { return uint32(V.size()); } const void* GetVertexData() const { return bCPU ? V.data() : nullptr; } const FVector3f& VertexPosition(uint32 I) const { return V[I]; } };
struct FStaticMeshVertexBuffer { std::vector<FVector2f> UV; uint32 GetNumTexCoords() const { return UV.empty() ? 0 : 1; } FVector2f GetVertexUV(uint32 V, uint32) const { return UV[V]; } };
struct FRawStaticIndexBuffer { std::vector<uint32> I; int32 GetNumIndices() const { return int32(I.size()); } uint32 GetIndex(const uint32 At) const { return I[At]; } };
struct FStaticMeshSection { int32 MaterialIndex = 0; uint32 FirstIndex = 0, NumTriangles = 0; };
struct FStaticMeshVertexBuffers { FStaticMeshVertexBuffer StaticMeshVertexBuffer; FPositionVertexBuffer PositionVertexBuffer; };
struct FStaticMeshLODResources { TArray<FStaticMeshSection> Sections; FStaticMeshVertexBuffers VertexBuffers; FRawStaticIndexBuffer IndexBuffer; };
struct FStaticMeshRenderData { TArray<FStaticMeshLODResources> LODResources; };
class UStaticMesh : public UObject { NATIVE_CLASS(UStaticMesh, UObject) FStaticMeshRenderData Data; UBodySetup Setup; FBoxSphereBounds Box; const FStaticMeshRenderData* GetRenderData() const { return &Data; } };
class UStaticMeshComponent : public UPrimitiveComponent { NATIVE_CLASS(UStaticMeshComponent, UPrimitiveComponent) UStaticMesh* Mesh = nullptr; virtual int32 GetNumMaterials() const { return 1; } UStaticMesh* GetStaticMesh() const { return Mesh; } virtual bool SetStaticMesh(UStaticMesh* M) { Mesh = M; return true; } UBodySetup* GetBodySetup() override { return Mesh ? &Mesh->Setup : nullptr; } FBoxSphereBounds CalcBounds(const FTransform& T) const override { FBoxSphereBounds B = Mesh ? Mesh->Box : FBoxSphereBounds(); B.Origin = T.TransformPosition(B.Origin); B.BoxExtent = B.BoxExtent * T.GetScale3D().GetAbs(); return B; } };
class UInstancedStaticMeshComponent : public UStaticMeshComponent { NATIVE_CLASS(UInstancedStaticMeshComponent, UStaticMeshComponent) TArray<FTransform> Instances; int32 GetInstanceCount() const { return Instances.Num(); } bool GetInstanceTransform(int32 I, FTransform& Out, bool bWorld = false) const { Out = bWorld ? Instances[I] * GetComponentTransform() : Instances[I]; return true; }
	virtual bool BatchUpdateInstancesTransforms(int32 First, const TArray<FTransform>& New, bool bWorld, bool, bool) { assert(!bWorld && First + New.Num() <= Instances.Num()); for (int32 I = 0; I < New.Num(); ++I) Instances[First + I] = New[I]; return true; }
	virtual TArray<int32> AddInstances(const TArray<FTransform>& New, bool, bool bWorld, bool = true) { assert(!bWorld); for (const FTransform& T : New) Instances.Add(T); return {}; }
	virtual void ClearInstances() { Instances.Reset(); } };
struct FProcMeshTangent {};
class UProceduralMeshComponent : public UPrimitiveComponent {
	NATIVE_CLASS(UProceduralMeshComponent, UPrimitiveComponent)
	struct FSection { TArray<FVector> V, N; TArray<int32> I; TArray<FVector2D> UV, UV1; }; std::map<int32, FSection> Sections; int Created = 0, Updated = 0;
	void CreateMeshSection(int32 S, const TArray<FVector>& V, const TArray<int32>& I, const TArray<FVector>& N, const TArray<FVector2D>& UV0, const TArray<FColor>& C, const TArray<FProcMeshTangent>& T, bool bCollision) { Sections[S] = { V, N, I, UV0, {} }; ++Created; }
	void ClearAllMeshSections() { Sections.clear(); }
	typedef const TArray<FVector2D>& FUVs;
	void CreateMeshSection(int32 S, const TArray<FVector>& V, const TArray<int32>& I, const TArray<FVector>& N, FUVs UV0, FUVs UV1, FUVs UV2, FUVs UV3, const TArray<FColor>& C, const TArray<FProcMeshTangent>& T, bool bCollision) { Sections[S] = { V, N, I, UV0, UV1 }; ++Created; }
	void UpdateMeshSection(int32 S, const TArray<FVector>& V, const TArray<FVector>& N, FUVs UV0, FUVs UV1, FUVs UV2, FUVs UV3, const TArray<FColor>& C, const TArray<FProcMeshTangent>& T) { UpdateMeshSection(S, V, N, UV0, C, T); Sections[S].UV1 = UV1; }
	void UpdateMeshSection(int32 S, const TArray<FVector>& V, const TArray<FVector>& N, const TArray<FVector2D>& UV0, const TArray<FColor>& C, const TArray<FProcMeshTangent>& T) { assert(Sections[S].V.Num() == V.Num()); Sections[S].V = V; Sections[S].N = N; ++Updated; }
};
class ULightComponent : public USceneComponent { public: void SetIntensity(float) {} };
class UDirectionalLightComponent : public ULightComponent { NATIVE_CLASS(UDirectionalLightComponent, ULightComponent) uint32 bAtmosphereSunLight : 1; };
class USkyLightComponent : public USceneComponent { NATIVE_CLASS(USkyLightComponent, USceneComponent) bool bRealTimeCapture = false; };
class USkyAtmosphereComponent : public USceneComponent { NATIVE_CLASS(USkyAtmosphereComponent, USceneComponent) };
class UCameraComponent : public USceneComponent { NATIVE_CLASS(UCameraComponent, USceneComponent) };
class USpringArmComponent : public USceneComponent { NATIVE_CLASS(USpringArmComponent, USceneComponent) float TargetArmLength = 300, CameraLagSpeed = 10, CameraRotationLagSpeed = 10; uint32 bEnableCameraLag : 1, bEnableCameraRotationLag : 1, bInheritRoll : 1, bInheritPitch : 1; TEnumAsByte<ECollisionChannel> ProbeChannel; };

class ULevel : public UObject { public: TArray<TObjectPtr<AActor>> Actors; };
class AActor : public UObject {
	NATIVE_CLASS(AActor, UObject)
	FTickFunction PrimaryActorTick; TObjectPtr<USceneComponent> RootComponent; UWorld* World = nullptr;
	UWorld* GetWorld() const override { return World; } USceneComponent* GetRootComponent() const { return RootComponent; } FTransform GetActorTransform() const { return RootComponent ? RootComponent->GetComponentTransform() : FTransform(); } FRotator GetActorRotation() const { return FRotator(GetActorTransform().GetRotation()); }
	bool SetActorLocationAndRotation(FVector P, const FQuat& Q, bool = false, FHitResult* = nullptr, ETeleportType T = ETeleportType::None) { RootComponent->SetWorldLocationAndRotation(P, Q, false, nullptr, T); return true; }
	template <class T> T* FindComponentByClass() const { for (const auto& O : UObject::All) if (O->Outer == this) if (T* C = dynamic_cast<T*>(O.get())) return C; return nullptr; }
	FVector GetActorLocation() const { return GetActorTransform().GetLocation(); } virtual void OnConstruction(const FTransform&) {} void FinishSpawning(const FTransform& Where); bool bPlayed = false;
	virtual void Tick(float) {} virtual void BeginPlay() {}
};
template <class T, int32 N = 24> class TInlineComponentArray : public TArray<T> { public: explicit TInlineComponentArray(const AActor* Actor) { for (const auto& O : UObject::All) if (O->Outer == Actor) if (T C = dynamic_cast<T>(O.get())) this->Add(C); } };
inline FRotator::FRotator(const FQuat& Q) { const double D = 180 / UE_DOUBLE_PI, S = Q.Z * Q.X - Q.W * Q.Y; Yaw = std::atan2(2 * (Q.W * Q.Z + Q.X * Q.Y), 1 - 2 * (Q.Y * Q.Y + Q.Z * Q.Z)) * D; Pitch = std::asin(std::clamp(2 * S, -1.0, 1.0)) * D; Roll = std::atan2(-2 * (Q.W * Q.X + Q.Y * Q.Z), 1 - 2 * (Q.X * Q.X + Q.Y * Q.Y)) * D; }
inline AActor* UActorComponent::GetOwner() const { for (UObject* O = Outer; O; O = O->Outer) if (AActor* A = dynamic_cast<AActor*>(O)) return A; return nullptr; }
inline UWorld* UActorComponent::GetWorld() const { return GetOwner() ? GetOwner()->GetWorld() : nullptr; }
class AStaticMeshActor : public AActor { NATIVE_CLASS(AStaticMeshActor, AActor) UStaticMeshComponent* Component = CreateDefaultSubobject<UStaticMeshComponent>(u"Mesh"); AStaticMeshActor() { RootComponent = Component; } UStaticMeshComponent* GetStaticMeshComponent() const { return Component; } };
struct FKey { const char* N; bool operator==(const FKey& O) const { return !std::strcmp(N, O.N); } };
struct EKeys { static constexpr FKey A{ "A" }, D{ "D" }, W{ "W" }, S{ "S" }, R{ "R" }, Left{ "Left" }, Right{ "Right" }, Up{ "Up" }, Down{ "Down" }, SpaceBar{ "SpaceBar" }, Gamepad_LeftX{ "Gamepad_LeftX" }, Gamepad_RightTriggerAxis{ "Gamepad_RightTriggerAxis" }, Gamepad_LeftTriggerAxis{ "Gamepad_LeftTriggerAxis" }, Gamepad_FaceButton_Bottom{ "Gamepad_FaceButton_Bottom" }, Gamepad_FaceButton_Top{ "Gamepad_FaceButton_Top" }; };
class AController : public AActor { public: class APawn* Pawn = nullptr; virtual void Possess(APawn* P); };
class APawn : public AActor { NATIVE_CLASS(APawn, AActor) AController* Controller = nullptr; AController* GetController() const { return Controller; } };
inline void AController::Possess(APawn* P) { Pawn = P; P->Controller = this; }
class APlayerCameraManager : public AActor { public: FVector Where; virtual FVector GetCameraLocation() const { return Where; } };
class APlayerController : public AController { NATIVE_CLASS(APlayerController, AController) TObjectPtr<APlayerCameraManager> PlayerCameraManager; std::map<std::string, float> Down; std::map<std::string, bool> Pressed; bool IsInputKeyDown(FKey K) const { return Down.count(K.N) && Down.at(K.N) != 0; } float GetInputAnalogKeyState(FKey K) const { return Down.count(K.N) ? Down.at(K.N) : 0; } bool WasInputKeyJustPressed(FKey K) const { return Pressed.count(K.N) != 0; } };
class AGameModeBase : public AActor { public: TSubclassOf<APawn> DefaultPawnClass; };
enum class ESpawnActorCollisionHandlingMethod : uint8 { Undefined, AlwaysSpawn }; struct FActorSpawnParameters { ESpawnActorCollisionHandlingMethod SpawnCollisionHandlingOverride; };

enum class EHeightfieldSource { None, Simple, Complex, Editor };
class ALandscapeProxy : public AActor { public: std::function<double(double, double)> Height; TOptional<float> GetHeightAtLocation(FVector P, EHeightfieldSource = EHeightfieldSource::Complex) const { return float(Height(P.X, P.Y)); } };
class ULandscapeHeightfieldCollisionComponent : public UPrimitiveComponent { public: int32 CollisionSizeQuads = 0; };

// ---- the world
namespace EWorldType { enum Type { None, Game, Editor, PIE }; }
struct FSubsystemCollectionBase {};
class UWorldSubsystem : public UObject { public: virtual void Initialize(FSubsystemCollectionBase&) {} virtual void Deinitialize() {} virtual void OnWorldBeginPlay(UWorld&) {} virtual bool DoesSupportWorldType(const EWorldType::Type) const { return true; } };
class UWorld : public UObject {
public:
	ULevel* PersistentLevel = NewObject<ULevel>(this); TArray<ULevel*> Levels = { PersistentLevel }; std::vector<UWorldSubsystem*> Subsystems; APlayerController* Player = nullptr; std::vector<AActor*> Spawned;
	UWorld* GetWorld() const override { return const_cast<UWorld*>(this); } float GetGravityZ() const { return -981; } const TArray<ULevel*>& GetLevels() const { return Levels; } APlayerController* GetFirstPlayerController() const { return Player; }
	template <class T> T* GetSubsystem() const { for (UWorldSubsystem* S : Subsystems) if (T* R = dynamic_cast<T*>(S)) return R; return nullptr; }
	bool OverlapMultiByObjectType(TArray<FOverlapResult>& Out, const FVector& P, const FQuat&, const FCollisionObjectQueryParams& Types, const FCollisionShape& Shape, const FCollisionQueryParams& Params) const { for (const auto& O : UObject::All) if (auto* C = dynamic_cast<UPrimitiveComponent*>(O.get())) if (C->GetOwner() && C->GetOwner() != Params.Ignored && C->GetWorld() == this && Types.Mask >> C->ObjectType & 1 && FVector::Dist(P, C->GetComponentLocation()) < Shape.Radius) Out.Add({ C }); return Out.Num() > 0; }
	template <class T> T* Place(T* Actor, const FTransform& Where) { Actor->World = this; if (Actor->RootComponent) Actor->RootComponent->Relative = FTransform(Where.GetRotation(), Where.GetLocation()); PersistentLevel->Actors.Add(Actor); Spawned.push_back(Actor); Actor->OnConstruction(Where); for (UActorComponent* C : TInlineComponentArray<UActorComponent*>(Actor)) { C->RegisterComponent(); if (auto* P = dynamic_cast<UPrimitiveComponent*>(C)) P->Bounds = P->CalcBounds(P->GetComponentTransform()); } return Actor; }
	void Play(AActor* Actor) { if (Actor->bPlayed) return; Actor->bPlayed = true; for (UActorComponent* C : TInlineComponentArray<UActorComponent*>(Actor)) C->BeginPlay(); Actor->BeginPlay(); }
	template <class T> T* SpawnActor(UClass* Class, const FTransform& Where) { T* A = dynamic_cast<T*>(Class->Make()); assert(A); A->Name = Class->Name; UObject::All.emplace_back(A); Place(A, Where); if (bPlaying) Play(A); return A; }
	template <class T> T* SpawnActor(UClass* Class, const FVector& P, const FRotator& R, const FActorSpawnParameters& = {}) { return SpawnActor<T>(Class, FTransform(R, P)); } template <class T> T* SpawnActor(const FVector& P, const FRotator& R, const FActorSpawnParameters& = {}) { return SpawnActor<T>(T::StaticClass(), FTransform(R, P)); }
	template <class T> T* SpawnActorDeferred(UClass* Class, const FTransform& Where) { T* A = dynamic_cast<T*>(Class->Make()); assert(A); A->Name = Class->Name; UObject::All.emplace_back(A); A->World = this; return A; }
	bool bPlaying = false;
};
struct FWorldDelegates { static inline TMulticast<ULevel*, UWorld*> LevelAddedToWorld, PreLevelRemovedFromWorld; };

// ---- files and plugins
inline std::string GPluginDir;
struct FPaths { template <class... T> static FString Combine(const FString& A, const T&... Rest) { std::string Out = Narrow(*A); ((Out += "/" + Text(Rest)), ...); return FString(Out.c_str()); } static std::string Text(const TCHAR* T) { return Narrow(T); } static std::string Text(const FString& T) { return Narrow(*T); } };
struct FFileHelper { static bool LoadFileToString(FString& Out, const TCHAR* Path) { FILE* F = std::fopen(Narrow(Path).c_str(), "rb"); if (!F) return false; std::string S; char B[65536]; size_t N; while ((N = std::fread(B, 1, sizeof B, F)) > 0) S.append(B, N); std::fclose(F); Out = FString(S.c_str()); return true; } };
class IPlugin { public: FString GetBaseDir() const { return FString(GPluginDir.c_str()); } };
class IPluginManager { public: static IPluginManager& Get() { static IPluginManager M; return M; } TSharedPtr<IPlugin> FindPlugin(const TCHAR* Name) { return std::make_shared<IPlugin>(); } };

// ---- the editor
namespace ELogVerbosity { enum Type { Error, Warning, Log }; }
class FFeedbackContext { public: std::string Last; template <class... T> void Logf(ELogVerbosity::Type, const TCHAR* Format, T... Args) { Last = Narrow(*FString::Printf(Format, Args...)); } };
class UFactory : public UObject { public: UClass* SupportedClass = nullptr; uint32 bCreateNew : 1, bEditorImport : 1, bText : 1; TArray<FString> Formats; int32 ImportPriority = 100; static constexpr int32 DefaultImportPriority = 100; static inline FString CurrentFilename; static FString GetCurrentFilename() { return CurrentFilename; } virtual bool FactoryCanImport(const FString&) { return false; } virtual UObject* FactoryCreateText(UClass*, UObject*, FName, EObjectFlags, UObject*, const TCHAR*, const TCHAR*&, const TCHAR*, FFeedbackContext*) { return nullptr; } };
namespace EReimportResult { enum Type { Failed, Succeeded, Cancelled }; }
class FReimportHandler { public: virtual ~FReimportHandler() {} virtual bool CanReimport(UObject*, TArray<FString>&) = 0; virtual void SetReimportPaths(UObject*, const TArray<FString>&) = 0; virtual EReimportResult::Type Reimport(UObject*) = 0; };
struct UAssetImportData { static FString SanitizeImportFilename(const FString& Path, const UPackage*) { return Path; } static FString ResolveImportFilename(const FString& Path, const UPackage*) { return Path; } };
