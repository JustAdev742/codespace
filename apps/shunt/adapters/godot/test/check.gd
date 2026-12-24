# Runs the extension in a real Godot without a window:  godot --headless --path build/godot --fixed-fps 60 --script res://test/check.gd
extends SceneTree

var failures := 0
var part := ""
var world: Node3D
const CARS := "res://addons/shunt/vehicles/"

func check(good: bool, what: String) -> void:
	if not good:
		failures += 1
		print("FAIL ", part, ": ", what)

func begin(title: String) -> void:
	if world:
		world.queue_free()
		await process_frame
	part = title
	world = Node3D.new()
	root.add_child(world)

func block(where: Vector3, size: Vector3, group := "", turn := Vector3.ZERO) -> StaticBody3D:
	var shape := BoxShape3D.new()
	shape.size = size
	return solid(StaticBody3D.new(), shape, where, group, turn)

func solid(body: PhysicsBody3D, shape: Shape3D, where: Vector3, group := "", turn := Vector3.ZERO) -> PhysicsBody3D:
	var holder := CollisionShape3D.new()
	holder.shape = shape
	body.add_child(holder)
	body.position = where
	body.rotation_degrees = turn
	if group:
		body.add_to_group(group)
	world.add_child(body)
	return body

func car(file: String, where := Transform3D.IDENTITY, dress := Callable()) -> ShuntVehicle:
	var v := ShuntVehicle.new()
	v.vehicle_file = CARS + file + ".json"
	v.player_input = false
	v.transform = where
	if dress:
		dress.call(v)
	world.add_child(v)
	return v

func run(seconds: float) -> void:
	for i in int(seconds * 60):
		await process_frame

func drawn(v: Node, prefix: String) -> Array[MeshInstance3D]:
	var out: Array[MeshInstance3D] = []
	for child in v.get_children(true):
		if str(child.name).begins_with(prefix):
			out.append(child if child is MeshInstance3D else child.get_child(0, true))
	return out

func vertices(m: MeshInstance3D) -> PackedVector3Array:
	var all := PackedVector3Array()
	for s in m.mesh.get_surface_count():
		all.append_array(m.mesh.surface_get_arrays(s)[Mesh.ARRAY_VERTEX])
	return all

func box_of(m: MeshInstance3D) -> AABB:
	var all := vertices(m)
	var box := AABB(all[0], Vector3.ZERO)
	for p in all:
		box = box.expand(p)
	return box

# Share of the triangles whose front, by Godot's rule (clockwise), is the side that the vertex normals point to.
func fronts(m: MeshInstance3D) -> float:
	var good := 0
	var count := 0
	for s in m.mesh.get_surface_count():
		var a: Array = m.mesh.surface_get_arrays(s)
		var p: PackedVector3Array = a[Mesh.ARRAY_VERTEX]
		var n: PackedVector3Array = a[Mesh.ARRAY_NORMAL]
		var t: PackedInt32Array = a[Mesh.ARRAY_INDEX]
		for i in range(0, t.size(), 3):
			var cross := (p[t[i + 1]] - p[t[i]]).cross(p[t[i + 2]] - p[t[i]])
			if cross.length() > 1e-10:
				count += 1
				good += 1 if cross.dot(n[t[i]] + n[t[i + 1]] + n[t[i + 2]]) < 0 else 0
	return float(good) / count

func _initialize() -> void:
	await process_frame
	for test in [driving, crash, crate, ground, soft_ground, own_mesh, trailers]:
		var before := failures
		await test.call()
		print("ok   " if failures == before else "FAIL ", part)
	await begin("")
	quit(1 if failures else 0)

func driving() -> void:
	await begin("driving")
	block(Vector3(0, -0.5, 0), Vector3(1000, 1, 1000), "shunt_asphalt")
	var where := Transform3D(Basis(Vector3.UP, PI / 2), Vector3(20, 0, 10))      # looks along +x
	var v := car("hatch", where)
	await run(2)
	check(v.get_id() >= 0 and v.global_position.distance_to(where.origin) < 0.03, "stands at %s" % v.global_position)
	var wheels := v.get_wheels()
	check(wheels.size() == 4 and wheels[0].on_ground and wheels[0].surface == "asphalt", "wheels %s" % wheels.size())
	var fl: Vector3 = v.global_transform.affine_inverse() * wheels[0].transform.origin
	var rr: Vector3 = v.global_transform.affine_inverse() * wheels[3].transform.origin
	check(fl.x > 0.6 and absf(fl.z) < 0.1 and rr.x < -0.6 and rr.z < -2, "front left %s, rear right %s" % [fl, rr])      # left is +x when looking along +z
	var load := 0.0
	for w in wheels:
		load += w.load
	check(load > 9000 and load < 16000, "wheels carry %f N" % load)
	v.throttle = 1
	await run(4)
	var moved := v.global_position - where.origin
	check(moved.x > 10 and absf(moved.z) < 1, "drove %s" % moved)
	check(v.get_speed_kmh() > 36 and v.get_state().velocity.x > 10, "%f km/h" % v.get_speed_kmh())
	v.throttle = 0.2
	v.steer = 0.5      # to the left: anticlockwise from above
	await run(1.5)
	check(v.get_state().angular_velocity.y > 0.05 and v.global_basis.z.z < -0.05, "turns at %f, looks along %s" % [v.get_state().angular_velocity.y, v.global_basis.z])
	var shown := drawn(v, "ShuntWheel")
	check(shown.size() == 4, "%d wheels are drawn" % shown.size())
	for i in shown.size():
		check(shown[i].global_position.distance_to(v.get_wheels()[i].transform.origin) < 0.001, "wheel %d is drawn elsewhere" % i)
		check(fronts(shown[i]) > 0.97, "%f of the faces of wheel %d look outwards" % [fronts(shown[i]), i])
	var body := drawn(v, "ShuntBody")
	var box := box_of(body[0])
	check(body.size() == 1 and fronts(body[0]) > 0.97 and box.end.y > 1.3 and box.end.y < 1.8 and box.position.y > 0 and box.end.z > 0.6 and box.end.z < 1.1, "body %s, %f of its faces look outwards" % [box, fronts(body[0])])
	# A ray of Godot's hits the car's box.
	await physics_frame
	var ray := PhysicsRayQueryParameters3D.create(v.global_position + Vector3(0, 5, 0) - v.global_basis.z, v.global_position + Vector3(0, 0.3, 0) - v.global_basis.z)
	var hit := world.get_world_3d().direct_space_state.intersect_ray(ray)
	check(hit and v.is_ancestor_of(hit.collider), "a ray hits %s" % hit)
	var physics: ShuntWorld = get_nodes_in_group("shunt_world")[0]
	check(get_nodes_in_group("shunt_world").size() == 1 and physics.get_step_milliseconds() > 0, "worlds")
	physics.set_process(false)
	v.place(where, 5)
	v.throttle = 0; v.steer = 0
	check(v.global_position.distance_to(where.origin) < 0.01 and absf(v.get_state().velocity.x - 5) < 0.1, "placed with %s" % v.get_state().velocity)
	var saved := physics.save_state()
	for i in 60: physics.step(1.0 / 60)
	var first := v.global_transform
	check(physics.restore_state(saved), "restore")
	for i in 60: physics.step(1.0 / 60)
	check(first == v.global_transform, "a second run from the saved state differs")
	physics.set_process(true)
	check(v.describe().contains("\"mass\""), "describe")

func crash() -> void:
	await begin("crash")
	block(Vector3(0, -0.5, 0), Vector3(1000, 1, 1000))
	block(Vector3(0, 1.5, 20), Vector3(20, 3, 2), "shunt_concrete")
	var v := car("sedan", Transform3D(Basis(), Vector3(1, 0, 0)))
	var seen := {"hits": 0, "force": 0.0, "at": Vector3.ZERO, "lost": []}
	v.impact.connect(func(force, at):
		seen.hits += 1
		if force > seen.force:
			seen.force = force
			seen.at = at)
	v.panel_torn_off.connect(func(panel): seen.lost.append(panel))
	await run(0.2)
	var before := box_of(drawn(v, "ShuntBody")[0])
	v.place(v.global_transform, 25)
	await run(3)
	var damage := v.get_damage()
	var after := box_of(drawn(v, "ShuntBody")[0])
	check(seen.hits > 0 and seen.force > 1e5 and absf(seen.at.z - 19) < 0.6 and absf(seen.at.x - 1) < 1.2, "%s" % seen)
	check(damage.energy > 1e5 and v.global_position.z < 19, "%s" % damage)
	check(before.end.z - after.end.z > 0.2 or damage.torn_off.size() > 0, "from %s to %s" % [before, after])
	check(seen.lost.size() == damage.torn_off.size(), "announced %s, gone %s" % [seen.lost, damage.torn_off])
	v.place(Transform3D(Basis(), Vector3(-30, 0, 0)))
	await run(0.1)
	check(v.get_damage().energy == 0 and absf(box_of(drawn(v, "ShuntBody")[0]).end.z - before.end.z) < 0.02, "repaired: %s, damage %s" % [box_of(drawn(v, "ShuntBody")[0]), v.get_damage()])
	# A tire that loses its air without any change to the body is heard of all the same, once.
	var flat: Array[int] = []
	v.tire_flat.connect(func(wheel): flat.append(wheel))
	v.cut_tire(2)
	await run(8)
	check(flat == [2] and v.get_damage().flat_tires.size() == 1 and v.get_wheels()[2].flat, "flat %s" % [flat])

func crate() -> void:
	await begin("pushing a crate")
	block(Vector3(0, -0.5, 0), Vector3(1000, 1, 1000))
	var shape := BoxShape3D.new()
	var b: RigidBody3D = solid(RigidBody3D.new(), shape, Vector3(0.4, 0.5, 5))
	b.mass = 200
	b.physics_material_override = PhysicsMaterial.new()
	b.physics_material_override.friction = 0.0
	var v := car("hatch")
	await run(0.6)
	v.gear = 0
	var mass := 0.0
	for w in v.get_wheels():
		mass += w.load / 9.8
	v.place(Transform3D.IDENTITY, 10)
	var before: float = v.get_state().velocity.z
	await run(1.0)
	var got := b.linear_velocity.z * b.mass
	var lost: float = (before - v.get_state().velocity.z - 0.17) * mass      # it loses 0.17 m/s by itself in this time
	check(b.linear_velocity.z > 5 and absf(got / lost - 1) < 0.06, "the crate got %f N s, the car lost %f" % [got, lost])
	# A light and a heavy body stand still beside a parked car; one that a script moves pushes it.
	v.place(Transform3D.IDENTITY)
	var mover: AnimatableBody3D = solid(AnimatableBody3D.new(), shape, Vector3(0, 0.6, -8))
	mover.sync_to_physics = false
	for i in 180:
		mover.position.z += 3.0 / 60
		await physics_frame
	await run(0.2)
	check(v.global_position.z > 0.5, "pushed to %s" % v.global_position)
	# Every shape of a body counts: a dumb-bell whose first ball is out of the way is hit on its second.
	var bell: RigidBody3D = solid(RigidBody3D.new(), shape, Vector3(4, 0.5, 26))
	bell.mass = 150
	var other := CollisionShape3D.new()
	other.shape = shape
	other.position.x = -3.6
	bell.add_child(other)
	v.place(Transform3D(Basis(), Vector3(0, 0, 18)), 8)
	await run(1.5)
	check(bell.global_position.z > 27 or bell.angular_velocity.length() > 0.3, "second shape: %s, turning %s" % [bell.global_position, bell.angular_velocity])

func ground() -> void:
	await begin("ground")
	block(Vector3(0, -0.5, 0), Vector3(20, 1, 20), "shunt_mud")
	var v := car("kart", Transform3D(Basis(), Vector3(0, 0.05, 0)))
	var ramp := ConvexPolygonShape3D.new()
	ramp.points = PackedVector3Array([Vector3(-3, 0, -5), Vector3(3, 0, -5), Vector3(-3, 0, 5), Vector3(3, 0, 5), Vector3(-3, 1, 5), Vector3(3, 1, 5)])
	solid(StaticBody3D.new(), ramp, Vector3(100, 0, 0))
	var on_ramp := car("kart", Transform3D(Basis(Vector3.RIGHT, -atan(0.1)), Vector3(100, 0.6, 0.5)))
	var map := HeightMapShape3D.new()
	map.map_width = 33
	map.map_depth = 65
	var heights := PackedFloat32Array()
	for z in 65:
		for x in 33:
			heights.append(0.05 * x + 0.02 * z)
	map.map_data = heights
	solid(StaticBody3D.new(), map, Vector3(200, 3, 0), "shunt_grass")      # height at the middle: 3 + 0.8 + 0.64
	var on_map := car("kart", Transform3D(Basis(), Vector3(200, 4.6, 0.5)))
	var sheet := ConcavePolygonShape3D.new()
	sheet.set_faces(PackedVector3Array([Vector3(-9, 0, -9), Vector3(9, 0, -9), Vector3(9, 0, 9), Vector3(-9, 0, -9), Vector3(9, 0, 9), Vector3(-9, 0, 9)]))      # clockwise from above
	var turned: StaticBody3D = solid(StaticBody3D.new(), sheet, Vector3(300, 2, 0))
	turned.scale = Vector3(1, 1, 1)
	var on_sheet := car("kart", Transform3D(Basis(), Vector3(300, 2.05, 0)))
	var pipe := CylinderShape3D.new()
	pipe.radius = 5
	pipe.height = 2
	solid(StaticBody3D.new(), pipe, Vector3(400, 0, 0))
	var on_pipe := car("kart", Transform3D(Basis(), Vector3(400, 1.05, 0.5)))
	solid(StaticBody3D.new(), WorldBoundaryShape3D.new(), Vector3(0, -20, 0))
	var falling := car("kart", Transform3D(Basis(), Vector3(50, -19.9, 0)))
	for one in [v, on_ramp, on_map, on_sheet, on_pipe, falling]:
		one.handbrake = 1
	await run(1.5)
	check(v.get_wheels()[0].surface == "mud" and v.global_position.y > -0.15 and v.global_position.y < 0.01, "mud: %s" % v.global_position)
	check(absf(on_ramp.global_position.y - (0.5 + 0.1 * on_ramp.global_position.z)) < 0.05 and absf(on_ramp.global_basis.z.y - 0.0995) < 0.02, "ramp: %s, looks along %s" % [on_ramp.global_position, on_ramp.global_basis.z])
	var p := on_map.global_position
	check(on_map.get_wheels()[0].surface == "grass" and absf(p.y - (3 + 0.05 * (p.x - 200 + 16) + 0.02 * (p.z + 32))) < 0.06, "height map: %s" % p)
	check(absf(on_sheet.global_position.y - 2) < 0.02 and absf(on_pipe.global_position.y - 1) < 0.02, "triangles: %s, cylinder: %s" % [on_sheet.global_position, on_pipe.global_position])
	check(absf(falling.global_position.y + 20) < 0.02, "endless plane: %s" % falling.global_position)
	# Ground that comes while the game runs, and goes.
	var late := car("kart", Transform3D(Basis(), Vector3(0, 10.05, 60)))
	var bridge := block(Vector3(0, 9.5, 60), Vector3(10, 1, 10))
	await run(1)
	check(absf(late.global_position.y - 10) < 0.05, "bridge: %s" % late.global_position)
	bridge.queue_free()
	await run(0.5)
	check(late.global_position.y < 9.5, "still on the bridge: %s" % late.global_position)

func soft_ground() -> void:
	await begin("soft ground")
	block(Vector3(0, -0.5, 0), Vector3(400, 1, 400), "shunt_asphalt")
	var physics := ShuntWorld.of(world)
	var mud: Dictionary = physics.get_surface("mud")
	check(mud.density > 1000 and mud.depth > 0.2 and mud.kphi > 0, "values of mud %s" % mud)
	check(physics.set_surface("clay", {"depth": 0.12}, "mud") and physics.get_surface("clay").kphi == mud.kphi, "clay")
	var pit := ShuntSoftGround.new()
	pit.surface = "clay"
	pit.size = Vector2(9, 21)
	pit.position = Vector3(3.02, 0, 12.01)      # between two cells
	world.add_child(pit)
	var v := car("sedan", Transform3D(Basis.IDENTITY, Vector3(3, 0, 0)))
	v.place(v.global_transform, 9)
	var version := physics.get_rut_version()
	v.throttle = 0.4
	await run(1.2)
	check(v.get_wheels()[3].surface == "clay" and physics.get_rut_version() > version, "on %s, ruts %d" % [v.get_wheels()[3].surface, physics.get_rut_version()])
	var wheel: Vector3 = v.get_wheels()[3].transform.origin
	var deep := physics.get_rut_depth(wheel)
	check(deep > 0.02 and deep < 0.15, "%f m deep under a wheel" % deep)
	# Both ways to read them agree, and the mesh follows.
	var all := physics.read_ruts(-20, 10, 200, 400)
	var wrong := 0
	var seen := 0
	for k in range(0, 400, 7):
		for i in range(0, 200, 3):
			var d := physics.get_rut_depth(Vector3((-20 + i + 0.5) / 16.0, 0, (10 + k + 0.5) / 16.0))
			wrong += 1 if absf(d - all[k * 200 + i]) > 1e-5 else 0
			seen += 1 if d != 0 else 0
	check(wrong == 0 and seen > 50, "%d cells wrong, %d pressed" % [wrong, seen])
	var pieces := 0
	var low := 0.0
	var high := 0.0
	var off := 0.0
	for child in pit.get_children(true):
		if child is MeshInstance3D:
			pieces += 1
			check(fronts(child) == 1, "faces look up")
			for p in vertices(child):
				p += pit.position
				low = minf(low, p.y)
				high = maxf(high, p.y)
				if absf(p.x - wheel.x) < 0.04 and absf(p.z - wheel.z) < 0.6:
					off = maxf(off, absf(physics.get_rut_depth(p) + p.y))
	check(pieces == 3 * 6 and low < -0.02 and high > 0.004 and off < 0.03, "%d pieces from %f to %f, off by %f" % [pieces, low, high, off])
	var state := physics.save_state()
	physics.clear_ruts()
	check(physics.get_rut_depth(wheel) == 0, "ruts are gone")
	check(physics.restore_state(state) and absf(physics.get_rut_depth(wheel) - deep) < 1e-6, "and back")
	check(not physics.restore_state(state.slice(0, state.size() / 2)), "half a state is refused")

func own_mesh() -> void:
	await begin("own mesh")
	block(Vector3(0, -0.5, 0), Vector3(1000, 1, 1000))
	block(Vector3(0, 1.5, 20), Vector3(20, 3, 2))
	var shell := MeshInstance3D.new()
	var paint := StandardMaterial3D.new()
	var dress := func(v: ShuntVehicle):
		var box := BoxMesh.new()
		box.size = Vector3(1.8, 1.1, 4.3)
		box.subdivide_width = 12; box.subdivide_height = 8; box.subdivide_depth = 30
		box.material = paint
		shell.mesh = box
		shell.position = Vector3(0, 0.8, -1.3)
		v.add_child(shell)
		var door := MeshInstance3D.new()
		var slab := BoxMesh.new()
		slab.size = Vector3(0.06, 0.6, 1.0)
		door.mesh = slab
		door.position = Vector3(0.93, 0.7, -1.3)
		door.add_to_group("shunt_door_front_left")
		v.add_child(door)
		var wheel := MeshInstance3D.new()
		wheel.mesh = CylinderMesh.new()
		wheel.scale = Vector3(0.6, 0.6, 0.6)
		wheel.add_to_group("shunt_wheel_1")
		wheel.name = "MyWheel"
		v.add_child(wheel)
	var v := car("sedan", Transform3D.IDENTITY, dress)
	await run(0.3)
	var own := drawn(v, "ShuntOwnBody")
	check(own.size() == 2 and not shell.visible and drawn(v, "ShuntBody").is_empty() and drawn(v, "ShuntWheel").size() == 3, "%d own bodies" % own.size())
	if own.size() < 2:
		return
	check(own[0].mesh.surface_get_material(0) == paint and fronts(own[0]) > 0.98, "material, %f of the faces look outwards" % fronts(own[0]))
	check(own[0].mesh.surface_get_arrays(0)[Mesh.ARRAY_TANGENT].size() == 4 * vertices(own[0]).size(), "tangents")
	check(absf(box_of(own[0]).size.z - 4.3) < 0.03 and absf(box_of(own[1]).size.z - 1.0) < 0.01, "%s, %s" % [box_of(own[0]), box_of(own[1])])
	var wheel: Node3D = v.get_node("MyWheel")
	check(wheel.global_position.distance_to(v.get_wheels()[1].transform.origin) < 0.01 and absf(wheel.global_basis.get_scale().x - 0.6) < 0.001, "own wheel at %s" % wheel.global_position)
	v.place(Transform3D.IDENTITY, 25)
	await run(2)
	check(box_of(own[0]).size.z < 4.05 or v.get_damage().torn_off.size() > 0, "%s after the crash" % box_of(own[0]))

func trailers() -> void:
	await begin("trailers, motorcycle, bad file")
	block(Vector3(0, -0.5, 0), Vector3(1000, 1, 1000))
	var truck := car("truck")
	var trailer := car("semitrailer", Transform3D(Basis(), Vector3(30, 0, 0)))
	var bike := car("bike", Transform3D(Basis(), Vector3(-20, 0, 0)))
	await run(0.5)
	check(truck.hitch(trailer), "cannot hitch")
	truck.throttle = 1
	await run(6)
	check(truck.global_position.z > 5 and absf(trailer.global_position.x) < 1, "truck at %s, trailer at %s" % [truck.global_position, trailer.global_position])
	check(bike.get_wheels().size() == 2 and bike.global_basis.y.y > 0.98 and drawn(bike, "ShuntFork").size() > 0, "bike %s" % bike.global_basis.y)
	var tracked := car("crawler", Transform3D(Basis(), Vector3(-40, 0, 0)))
	var belts: Array[MultiMeshInstance3D] = []
	for child in tracked.get_children(true):
		if child is MultiMeshInstance3D:
			belts.append(child)
	check(belts.size() == 2 and belts[0].multimesh.instance_count == 68 and belts[0].multimesh.mesh.get_surface_count() > 0, "%d belts" % belts.size())
	tracked.throttle = 1
	await run(2)
	var low := INF
	var high := -INF
	var side := 0.0
	var places := belts[0].multimesh.buffer      # a server without a screen keeps the buffer, but does not read transforms from it
	for i in 68:
		var at := tracked.global_transform * Vector3(places[12 * i + 3], places[12 * i + 7], places[12 * i + 11])
		low = minf(low, at.y)
		high = maxf(high, at.y)
		side += (at.x + 40) / 68
	check(tracked.global_position.z > 3 and low > 0 and low < 0.08 and high > 0.6 and high < 1.1 and absf(side - 1.08) < 0.05, "shoes between %.3f and %.3f m, %.2f m to the left" % [low, high, side])
	tracked.cut_tire(4)
	await run(0.2)
	check(belts[0].multimesh.visible_instance_count == 0 and belts[1].multimesh.visible_instance_count == 68, "the left track is off")
	trailer.unhitch(true)
	truck.queue_free()      # a vehicle that goes while others stay
	await run(0.3)
	check(trailer.get_id() >= 0 and get_nodes_in_group("shunt_world").size() == 1, "after the truck has gone")
	var file := FileAccess.open("user://bad.json", FileAccess.WRITE)
	file.store_string("{ \"format\": \"shunt-vehicle/1\", \"mass\": -5 }")
	file.close()
	var bad := ShuntVehicle.new()
	bad.vehicle_file = "user://bad.json"
	world.add_child(bad)
	check(bad.get_id() == -1, "made a vehicle from a bad file")
