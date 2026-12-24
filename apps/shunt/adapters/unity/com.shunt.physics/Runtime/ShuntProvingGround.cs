using UnityEngine;
#if ENABLE_INPUT_SYSTEM && SHUNT_INPUT_SYSTEM
using UnityEngine.InputSystem;
#endif

namespace Shunt
{
    /// <summary>A place to try a car, built from boxes when the game starts: a crash wall, a ramp, a rough road, a mud pit and a stack of crates. R puts the car back.</summary>
    [AddComponentMenu("Shunt/Shunt Proving Ground")]
    [DefaultExecutionOrder(-100)]
    public class ShuntProvingGround : MonoBehaviour
    {
        [Tooltip("Made when it is empty, with a camera behind it.")] public ShuntVehicle car;
        Vector3 start;
        Quaternion turn;

        void Awake()
        {
            Color stone = new Color(0.6f, 0.6f, 0.56f), orange = new Color(0.75f, 0.25f, 0.08f);
            // Asphalt all round an opening for the mud pit.
            Color tar = new Color(0.2f, 0.2f, 0.21f);
            Block(new Vector3(-117, -0.5f, 100), new Vector3(166, 1, 500), tar, GroundSurface.Asphalt);
            Block(new Vector3(89, -0.5f, 100), new Vector3(222, 1, 500), tar, GroundSurface.Asphalt);
            Block(new Vector3(-28, -0.5f, -60), new Vector3(12, 1, 180), tar, GroundSurface.Asphalt);
            Block(new Vector3(-28, -0.5f, 210), new Vector3(12, 1, 280), tar, GroundSurface.Asphalt);
            Block(new Vector3(0, 1.2f, 90), new Vector3(14, 2.4f, 1.5f), orange, GroundSurface.Concrete);
            Block(new Vector3(-14, 0.35f, 45), new Vector3(5, 0.5f, 14), orange, GroundSurface.Metal).transform.rotation = transform.rotation * Quaternion.Euler(-9, 0, 0);
            GameObject pit = new GameObject("Mud pit");
            pit.SetActive(false);
            pit.transform.SetParent(transform, false);
            pit.transform.localPosition = new Vector3(-28, 0, 50);
            pit.AddComponent<ShuntSoftGround>().size = new Vector2(12, 40);
            pit.SetActive(true);
            for (int i = 0; i < 24; ++i) Block(new Vector3(14 + (i % 2 == 0 ? -0.9f : 0.9f), 0, 20 + 1.8f * i), new Vector3(1.7f, 0.12f, 0.6f), stone, GroundSurface.Concrete);
            for (int i = 0; i < 12; ++i)
            {
                GameObject crate = Block(new Vector3(-2.6f + 1.05f * (i % 6), 0.5f + i / 6, 60), Vector3.one, new Color(0.55f, 0.4f, 0.22f), GroundSurface.Asphalt);
                crate.AddComponent<Rigidbody>().mass = 40;
            }
            if (car == null)
            {
                GameObject o = new GameObject("Car");
                o.transform.SetPositionAndRotation(transform.position, transform.rotation);
                car = o.AddComponent<ShuntVehicle>();
                Camera eye = Camera.main;
                if (eye == null) { eye = new GameObject("Camera").AddComponent<Camera>(); eye.tag = "MainCamera"; }
                if (eye.GetComponent<ShuntCamera>() == null) eye.gameObject.AddComponent<ShuntCamera>().target = car;
            }
            start = car.transform.position;
            turn = car.transform.rotation;
        }

        void Update()
        {
#if ENABLE_INPUT_SYSTEM && SHUNT_INPUT_SYSTEM
            bool again = (Keyboard.current != null && Keyboard.current.rKey.wasPressedThisFrame) || (Gamepad.current != null && Gamepad.current.buttonNorth.wasPressedThisFrame);
#else
            bool again = Input.GetKeyDown(KeyCode.R);
#endif
            if (again) car.Place(start, turn);
        }

        GameObject Block(Vector3 at, Vector3 size, Color colour, GroundSurface surface)
        {
            GameObject o = GameObject.CreatePrimitive(PrimitiveType.Cube);
            o.transform.SetParent(transform, false);
            o.transform.localPosition = at;
            o.transform.localScale = size;
            o.GetComponent<Renderer>().material.color = colour;
            o.AddComponent<ShuntSurface>().surface = surface;
            return o;
        }
    }
}
