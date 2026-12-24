using System;
using UnityEngine;

namespace Shunt
{
    /// <summary>Own1 to Own8 are asphalt until you give them values with ShuntWorld.SetSurface.</summary>
    public enum GroundSurface { Asphalt, WetAsphalt, Concrete, Gravel, Dirt, Mud, Sand, Grass, Snow, Ice, Metal, Rumble, Own1, Own2, Own3, Own4, Own5, Own6, Own7, Own8 }

    /// <summary>What a kind of ground does to tires.</summary>
    [Serializable]
    public struct ShuntSurfaceValues
    {
        [Tooltip("Peak friction relative to dry asphalt.")] public float grip;
        [Tooltip("Sliding friction relative to peak friction.")] public float slide;
        [Tooltip("Rolling resistance added to the tire's own.")] public float rolling;
        [Tooltip("Height [m] and wavelength [m] of small bumps.")] public float roughness, roughnessLength;
        [Tooltip("Standing water [m].")] public float waterDepth;
        [Tooltip("Soft ground, by Bekker: pressure = (kc / width + kphi) sinkage^n [N/m^(n+1), N/m^(n+2)]. Zero stiffness means hard ground.")] public float kc, kphi, n;
        [Tooltip("Strength of the soil: cohesion [Pa], tangent of the friction angle.")] public float cohesion, tanPhi;
        [Tooltip("How far it has to be sheared until it holds fully [m].")] public float shearK;
        [Tooltip("[kg/m^3]")] public float density;
        [Tooltip("Of the soft layer, with hard ground below it [m]. Zero: no bottom.")] public float depth;
    }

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
