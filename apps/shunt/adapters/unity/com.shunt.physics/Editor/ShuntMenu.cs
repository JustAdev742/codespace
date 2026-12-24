using UnityEditor;
using UnityEngine;

namespace Shunt
{
    static class ShuntMenu
    {
        [MenuItem("GameObject/Shunt/Vehicle", false, 10)] static void Vehicle(MenuCommand command) => Make<ShuntVehicle>("Vehicle", command);
        [MenuItem("GameObject/Shunt/Proving Ground", false, 10)] static void ProvingGround(MenuCommand command) => Make<ShuntProvingGround>("Proving Ground", command);
        [MenuItem("GameObject/Shunt/Soft Ground", false, 10)] static void SoftGround(MenuCommand command) => Make<ShuntSoftGround>("Soft Ground", command);
        [MenuItem("GameObject/Shunt/World", false, 10)] static void World(MenuCommand command) => Make<ShuntWorld>("Shunt World", command);

        static void Make<T>(string name, MenuCommand command) where T : Component
        {
            GameObject o = new GameObject(name, typeof(T));
            GameObjectUtility.SetParentAndAlign(o, command.context as GameObject);
            Undo.RegisterCreatedObjectUndo(o, "Create " + name);
            Selection.activeObject = o;
        }
    }

    [CustomEditor(typeof(ShuntVehicle))]
    sealed class ShuntVehicleEditor : Editor
    {
        public override void OnInspectorGUI()
        {
            DrawDefaultInspector();
            if (GUILayout.Button("Copy the vehicle file with every value filled in"))
            {
                EditorGUIUtility.systemCopyBuffer = ((ShuntVehicle)target).Describe();
                Debug.Log("Shunt: the vehicle file is on the clipboard. Paste it into a new .json file, change it, and choose it as Vehicle File.");
            }
            ShuntVehicle v = (ShuntVehicle)target;
            if (Application.isPlaying && v.Exists) EditorGUILayout.HelpBox($"{v.Speed * 3.6f:0} km/h, gear {v.Gear}, {v.EngineRpm:0} rpm\nPhysics {ShuntWorld.Instance.StepMilliseconds:0.00} ms", MessageType.None);
        }
        public override bool RequiresConstantRepaint() => Application.isPlaying;
    }
}
