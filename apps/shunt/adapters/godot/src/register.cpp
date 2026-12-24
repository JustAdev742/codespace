#include <godot_cpp/core/class_db.hpp>
#include <godot_cpp/godot.hpp>

#include "shunt_soft_ground.h"
#include "shunt_vehicle.h"
#include "shunt_world.h"

using namespace godot;

static void start(ModuleInitializationLevel level) {
  if (level != MODULE_INITIALIZATION_LEVEL_SCENE) return;
  GDREGISTER_CLASS(ShuntWorld);
  GDREGISTER_CLASS(ShuntVehicle);
  GDREGISTER_CLASS(ShuntSoftGround);
}
static void stop(ModuleInitializationLevel) {}

extern "C" GDExtensionBool GDE_EXPORT shunt_init(GDExtensionInterfaceGetProcAddress get, GDExtensionClassLibraryPtr library, GDExtensionInitialization *out) {
  GDExtensionBinding::InitObject init(get, library, out);
  init.register_initializer(start);
  init.register_terminator(stop);
  init.set_minimum_library_initialization_level(MODULE_INITIALIZATION_LEVEL_SCENE);
  return init.init();
}
