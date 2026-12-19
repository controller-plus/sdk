using System.Collections.Generic;
using UnityEngine;

// Use of PhoneSeats: one cube per phone. Put this and PhoneSeats on the same GameObject, then press Play.
// Replace the cube with your own player object. The join QR and code are drawn by the lobby in the top right corner.
[RequireComponent(typeof(PhoneSeats))]
public sealed class SeatsExample : MonoBehaviour
{
    [SerializeField] private string relayOrigin = ""; // leave empty; only for a relay you run yourself
    private PhoneSeats seats;
    private readonly Dictionary<string, Transform> cubes = new Dictionary<string, Transform>();

    private void Start()
    {
        Application.runInBackground = true; // phones keep playing while another window has focus
        seats = GetComponent<PhoneSeats>();
        seats.SeatJoined += (seat, pad) =>
        {
            if (!cubes.ContainsKey(seat)) cubes[seat] = GameObject.CreatePrimitive(PrimitiveType.Cube).transform;
        };
        seats.SeatFreed += seat =>
        {
            if (cubes.TryGetValue(seat, out var cube)) { Destroy(cube.gameObject); cubes.Remove(seat); }
        };
        seats.OpenRoom("my-game", "My Game", 4, relayOrigin);
    }

    private void Update()
    {
        foreach (var entry in cubes)
        {
            Vector2 move = seats.Stick(entry.Key);
            entry.Value.position += new Vector3(move.x, 0, move.y) * (4 * Time.deltaTime);
            if (seats.Pressed(entry.Key)) seats.Buzz(entry.Key); // only this phone buzzes
        }
    }
}
