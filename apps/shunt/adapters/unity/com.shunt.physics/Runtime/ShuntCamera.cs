using UnityEngine;

namespace Shunt
{
    /// <summary>A camera behind a vehicle that takes its time to follow.</summary>
    [AddComponentMenu("Shunt/Shunt Camera")]
    public class ShuntCamera : MonoBehaviour
    {
        public ShuntVehicle target;
        public float distance = 6.8f, height = 1.5f;
        Vector3 heading = Vector3.forward;

        void LateUpdate()
        {
            if (target == null) return;
            Transform car = target.transform;
            Vector3 to = target.Velocity.magnitude > 4 ? target.Velocity : car.forward;
            to.y = 0;
            if (to.magnitude > 0.1f) heading = Vector3.Slerp(heading, to.normalized, 1 - Mathf.Exp(-4 * Time.deltaTime)).normalized;
            Vector3 middle = car.position - car.forward * 1.2f + Vector3.up * 0.9f;
            transform.position = middle - heading * distance + Vector3.up * height;
            transform.LookAt(middle + heading * 2);
        }
    }
}
