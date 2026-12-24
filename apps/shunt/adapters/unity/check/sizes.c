/* What Native.cs has to agree with. */
#include <stdio.h>
#include "shunt/shunt.h"
int main(void) {
  printf("%zu %zu %zu %zu %zu %zu %zu %zu %zu %zu %zu %zu\n", sizeof(sh_world_desc), sizeof(sh_surface), sizeof(sh_body_desc), sizeof(sh_vehicle_info), sizeof(sh_mesh_part), sizeof(sh_mesh), sizeof(sh_controls), sizeof(sh_assists), sizeof(sh_wheel_state), sizeof(sh_vehicle_state), sizeof(sh_damage), sizeof(sh_shoe));
  return 0;
}
