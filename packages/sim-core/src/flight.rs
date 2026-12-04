// Elevated pool practice. Distances are metres and time is seconds. The cloth
// impulse follows a downward centre strike and a restitution-limited bed bounce.
use super::{Ball, EPS, G, REST_CONTACT_SPEED};

pub(super) const BED_RESTITUTION: f64 = 0.47;
pub(super) const MIN_BOUNCE_SPEED: f64 = 0.115;

fn evaluate(coefficients: &[f64], x: f64) -> f64 {
    coefficients
        .iter()
        .rev()
        .fold(0.0, |value, coef| value * x + coef)
}
// Isolate roots on monotone intervals separated by the derivative's roots.
// The relative ballistic path gives at most a quartic and a CCD window of 1/240 s.
fn roots(c: &[f64], limit: f64, result: &mut Vec<f64>) {
    let mut n = c.len();
    while n > 1 && c[n - 1].abs() < 1e-17 {
        n -= 1;
    }
    if n < 2 {
        return;
    }
    if n == 2 {
        let t = -c[0] / c[1];
        if t > 0.0 && t < limit {
            result.push(t)
        }
        return;
    }
    let derivative: Vec<f64> = (1..n).map(|k| c[k] * k as f64).collect();
    let mut bounds = vec![0.0];
    roots(&derivative, limit, &mut bounds);
    bounds.push(limit);
    for w in bounds.windows(2) {
        let (mut a, mut b) = (w[0], w[1]);
        let begin = evaluate(&c[..n], a);
        let end = evaluate(&c[..n], b);
        if a > 0.0 && begin.abs() < 1e-15 {
            result.push(a)
        }
        if begin * end >= 0.0 {
            continue;
        }
        for _ in 0..40 {
            let mid = (a + b) * 0.5;
            if evaluate(&c[..n], mid) * begin > 0.0 {
                a = mid
            } else {
                b = mid
            }
        }
        result.push((a + b) * 0.5);
    }
}
pub(super) fn impact(a: &Ball, b: &Ball, r: f64, limit: f64) -> Option<f64> {
    let dp = b.p - a.p;
    let dv = b.vel - a.vel;
    let z = b.z - a.z;
    let vz = b.vz - a.vz;
    if dp.len() > 2.0 * r + dv.len() * limit + 0.00001 {
        return None;
    }
    let az = 0.5 * G * ((a.flying as i32 - b.flying as i32) as f64);
    let c = [
        dp.dot(dp) + z * z - 4.0 * r * r,
        2.0 * (dp.dot(dv) + z * vz),
        dv.dot(dv) + vz * vz + 2.0 * z * az,
        2.0 * vz * az,
        az * az,
    ];
    if c[0] <= 1e-12 && c[1] < -4.0 * r * REST_CONTACT_SPEED {
        return Some(0.0);
    }
    let mut times = Vec::new();
    roots(&c, limit + EPS, &mut times);
    times.into_iter().find(|t| {
        c[1] + 2.0 * c[2] * t + 3.0 * c[3] * t * t + 4.0 * c[4] * t * t * t
            < -4.0 * r * REST_CONTACT_SPEED
    })
}
pub(super) fn touchdown(b: &Ball, r: f64) -> f64 {
    (b.vz + (b.vz * b.vz + 2.0 * G * (b.z - r).max(0.0)).sqrt()) / G
}
pub(super) fn land(b: &mut Ball, r: f64) {
    let speed = (-b.vz).max(0.0);
    let slip = b.vel + b.omega.perp() * r;
    if slip.len() > EPS {
        let change =
            slip.unit() * (-((1.0 + BED_RESTITUTION) * 0.16 * speed).min(slip.len() / 3.5));
        b.vel = b.vel + change;
        b.omega = b.omega - change.perp() * (2.5 / r);
    }
    b.z = r;
    b.vz = speed * BED_RESTITUTION;
    b.flying = b.vz > MIN_BOUNCE_SPEED;
    if !b.flying {
        b.vz = 0.0
    }
}
pub(super) fn collide(a: &mut Ball, b: &mut Ball, r: f64, e: f64) -> f64 {
    let horizontal = b.p - a.p;
    let height = b.z - a.z;
    let distance = (horizontal.dot(horizontal) + height * height)
        .sqrt()
        .max(EPS);
    let n = horizontal * (1.0 / distance);
    let nz = height / distance;
    let closing = -((b.vel - a.vel).dot(n) + (b.vz - a.vz) * nz);
    if closing <= 0.0 {
        return 0.0;
    }
    // A supported ball cannot accept downward momentum. Its support takes that
    // part of the impulse. Airborne components retain equal sphere masses.
    let fa = a.flying || nz < 0.0;
    let fb = b.flying || nz > 0.0;
    let effective = 2.0 * n.dot(n) + (fa as u8 as f64 + fb as u8 as f64) * nz * nz;
    let j = (1.0 + e) * closing / effective.max(EPS);
    a.vel = a.vel - n * j;
    b.vel = b.vel + n * j;
    if fa {
        a.vz -= j * nz;
        a.flying = a.z > r + EPS || a.vz > EPS || a.flying
    }
    if fb {
        b.vz += j * nz;
        b.flying = b.z > r + EPS || b.vz > EPS || b.flying
    }
    closing
}
