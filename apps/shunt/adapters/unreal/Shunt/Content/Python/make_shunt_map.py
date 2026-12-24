"""Makes the sample map /Game/Shunt/ProvingGround: a ShuntProvingGround in an empty level, saved and opened.

In the editor, with the Python Editor Script Plugin on: Tools, Execute Python Script, and pick this file.
"""
import unreal

levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)

path = "/Game/Shunt/ProvingGround"
if unreal.EditorAssetLibrary.does_asset_exist(path):
    levels.load_level(path)
else:
    if not levels.new_level(path):
        raise RuntimeError("could not make " + path)
    place = actors.spawn_actor_from_class(unreal.ShuntProvingGround, unreal.Vector(0, 0, 0))
    place.set_actor_label("Proving ground")
    if not levels.save_current_level():
        raise RuntimeError("could not save " + path)
unreal.log("Shunt: open " + path + " and press Play")
