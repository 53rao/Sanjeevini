"""Small dependency-free geohash encoder for the Sightings table partition key."""

ALPHABET = "0123456789bcdefghjkmnpqrstuvwxyz"


def encode(latitude: float, longitude: float, precision: int = 5) -> str:
    if not -90 <= latitude <= 90 or not -180 <= longitude <= 180:
        raise ValueError("Coordinates are out of range")
    lat_range = [-90.0, 90.0]
    lon_range = [-180.0, 180.0]
    bits = [16, 8, 4, 2, 1]
    value = 0
    bit = 0
    even = True
    result = []
    while len(result) < precision:
        bounds = lon_range if even else lat_range
        coordinate = longitude if even else latitude
        midpoint = (bounds[0] + bounds[1]) / 2
        if coordinate >= midpoint:
            value |= bits[bit]
            bounds[0] = midpoint
        else:
            bounds[1] = midpoint
        even = not even
        if bit < 4:
            bit += 1
        else:
            result.append(ALPHABET[value])
            bit = 0
            value = 0
    return "".join(result)
