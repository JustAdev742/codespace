# A camera behind the car that takes its time to follow. It runs after the vehicles have moved: see its process priority.
extends Camera3D

@export var target: NodePath
@export var distance := 6.8
@export var height := 1.5

var heading := Vector3.BACK

func _process(delta: float) -> void:
	var car := get_node_or_null(target) as ShuntVehicle
	if car == null:
		return
	var velocity: Vector3 = car.get_state().get("velocity", Vector3.ZERO)
	var to := velocity if velocity.length() > 4.0 else car.global_basis.z
	to.y = 0.0
	if to.length() > 0.1:
		heading = heading.slerp(to.normalized(), 1.0 - exp(-4.0 * delta)).normalized()
	var middle := car.global_position - car.global_basis.z * 1.2 + Vector3.UP * 0.9
	global_position = middle - heading * distance + Vector3.UP * height
	look_at(middle + heading * 2.0)
