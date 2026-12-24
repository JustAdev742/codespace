using UnityEngine;

namespace Shunt
{
    /// <summary>
    /// Says what a mesh below a ShuntVehicle is: a wheel, a shoe of the tracks, or a part of the body that can come off. Meshes without it belong to the part of the
    /// generated body that they are nearest to. Centre a wheel on its axle, which runs along x. A shoe lies on the ground at the origin, seen
    /// from the vehicle, and its materials need GPU Instancing.
    /// </summary>
    [AddComponentMenu("Shunt/Shunt Part")]
    public class ShuntPart : MonoBehaviour
    {
        public enum Kind { Body, Wheel, Shoe }
        public Kind kind = Kind.Body;
        public ShuntPanel panel = ShuntPanel.Shell;
        [Tooltip("0 front left, 1 front right, 2 rear left ...")] public int wheel;
    }
}
