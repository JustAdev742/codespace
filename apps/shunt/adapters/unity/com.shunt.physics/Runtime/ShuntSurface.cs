using System;
using UnityEngine;

namespace Shunt
{
    public enum GroundSurface { Asphalt, WetAsphalt, Concrete, Gravel, Dirt, Mud, Sand, Grass, Snow, Ice, Metal, Rumble }

    /// <summary>What the ground is made of: put it on an object, and it holds for the colliders of that object and of those below it.</summary>
    [AddComponentMenu("Shunt/Shunt Surface")]
    public class ShuntSurface : MonoBehaviour
    {
        public GroundSurface surface = GroundSurface.Asphalt;
    }

    /// <summary>What the layers of terrains are made of.</summary>
    [Serializable]
    public struct ShuntTerrainLayer
    {
        public TerrainLayer layer;
        public GroundSurface surface;
    }
}
