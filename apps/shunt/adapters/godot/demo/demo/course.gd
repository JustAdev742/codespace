# Builds the course from plain boxes, shows the speed, and puts the car back with R.
extends Node3D

@onready var car: ShuntVehicle = $Car
@onready var text: Label = $Text
var start: Transform3D

func _ready() -> void:
	start = car.global_transform
	# Asphalt all round an opening for the mud pit.
	for part in [[Vector3(-117, -0.5, 100), Vector3(166, 1, 500)], [Vector3(89, -0.5, 100), Vector3(222, 1, 500)],
			[Vector3(-28, -0.5, -60), Vector3(12, 1, 180)], [Vector3(-28, -0.5, 210), Vector3(12, 1, 280)]]:
		block(part[0], part[1], Color.WHITE, "shunt_asphalt").get_child(1).material_override = squares()
	var pit := ShuntSoftGround.new()
	pit.size = Vector2(12, 40)
	pit.position = Vector3(-28, 0, 50)
	add_child(pit)
	block(Vector3(0, 1.2, 90), Vector3(14, 2.4, 1.5), Color(0.75, 0.25, 0.08), "shunt_concrete")
	block(Vector3(14, 0.35, 45), Vector3(5, 0.5, 14), Color(0.75, 0.25, 0.08), "shunt_metal", Vector3(-9, 0, 0))
	for i in 24:
		block(Vector3(-14 + (0.9 if i % 2 else -0.9), 0, 20 + 1.8 * i), Vector3(1.7, 0.12, 0.6), Color(0.6, 0.6, 0.56), "shunt_concrete")
	for i in 12:
		crate(Vector3(-2.6 + 1.05 * (i % 6), 0.5 + 1.0 * (i / 6), 60))
	car.panel_torn_off.connect(func(panel): print("lost its ", panel))
	car.wheel_lost.connect(func(wheel): print("lost wheel ", wheel))

func _process(_delta: float) -> void:
	if Input.is_physical_key_pressed(KEY_R) or Input.is_joy_button_pressed(0, JOY_BUTTON_Y):
		car.place(start)
	var state := car.get_state()
	if state:
		text.text = "%d km/h   gear %d   %d rpm\nW A S D or a gamepad, space: handbrake, R: start again" % [absf(car.get_speed_kmh()), state.gear, state.engine_rpm]

func block(where: Vector3, size: Vector3, colour: Color, surface: String, turn := Vector3.ZERO) -> StaticBody3D:
	var body := StaticBody3D.new()
	body.add_to_group(surface)
	fill(body, size, colour)
	body.position = where
	body.rotation_degrees = turn
	add_child(body)
	return body

# Dark ground with a line every 5 m, so that speed can be seen.
func squares() -> ShaderMaterial:
	var material := ShaderMaterial.new()
	material.shader = Shader.new()
	material.shader.code = """shader_type spatial;
varying vec2 at;
void vertex() { at = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xz / 5.0; }
void fragment() {
	vec2 width = fwidth(at) + 0.012;
	vec2 line = smoothstep(width, vec2(0.0), abs(fract(at + 0.5) - 0.5)) * min(vec2(0.024) / width, 1.0);
	ALBEDO = mix(vec3(0.15), vec3(0.5), max(line.x, line.y));
	ROUGHNESS = 0.9;
	SPECULAR = 0.2;
}"""
	return material

func crate(where: Vector3) -> void:
	var body := RigidBody3D.new()
	body.mass = 40
	fill(body, Vector3.ONE, Color(0.55, 0.4, 0.22))
	body.position = where
	add_child(body)

func fill(body: PhysicsBody3D, size: Vector3, colour: Color) -> void:
	var shape := CollisionShape3D.new()
	shape.shape = BoxShape3D.new()
	shape.shape.size = size
	body.add_child(shape)
	var mesh := MeshInstance3D.new()
	mesh.mesh = BoxMesh.new()
	mesh.mesh.size = size
	mesh.mesh.material = StandardMaterial3D.new()
	mesh.mesh.material.albedo_color = colour
	mesh.mesh.material.roughness = 0.85
	body.add_child(mesh)
