//! Single-instance Wasm ABI. Coordinates follow the canonical right-handed bed frame.
use std::ops::{Add, Mul, Neg, Sub};
mod flight;

const DT: f64 = 1.0 / 240.0;
const EPS: f64 = 1e-9;
const GROUP_TIME: f64 = 1e-8;
// Ignore sub-0.1 mm/s closing speeds at resting contacts (under 0.42 µm per cloth step).
const REST_CONTACT_SPEED: f64 = 0.0001;
const G: f64 = 9.80665;
const INPUT_CAP: usize = 4096;
const RECORD: usize = 11;

#[derive(Clone, Copy, Default)]
struct V {
    x: f64,
    y: f64,
}
fn v(x: f64, y: f64) -> V {
    V { x, y }
}
impl V {
    fn dot(self, p: V) -> f64 {
        self.x * p.x + self.y * p.y
    }
    fn cross(self, p: V) -> f64 {
        self.x * p.y - self.y * p.x
    }
    fn len(self) -> f64 {
        self.dot(self).sqrt()
    }
    fn unit(self) -> V {
        let s = self.len();
        if s > EPS {
            self * (1.0 / s)
        } else {
            V::default()
        }
    }
    fn perp(self) -> V {
        v(-self.y, self.x)
    }
}
impl Add for V {
    type Output = V;
    fn add(self, b: V) -> V {
        v(self.x + b.x, self.y + b.y)
    }
}
impl Sub for V {
    type Output = V;
    fn sub(self, b: V) -> V {
        v(self.x - b.x, self.y - b.y)
    }
}
impl Mul<f64> for V {
    type Output = V;
    fn mul(self, k: f64) -> V {
        v(self.x * k, self.y * k)
    }
}
impl Neg for V {
    type Output = V;
    fn neg(self) -> V {
        v(-self.x, -self.y)
    }
}

struct Line {
    a: V,
    b: V,
    dir: V,
    n: V,
    length: f64,
    jaw: bool,
}
impl Line {
    fn new(a: V, b: V, jaw: bool) -> Self {
        let dir = (b - a).unit();
        Self {
            a,
            b,
            dir,
            n: dir.perp(),
            length: (b - a).len(),
            jaw,
        }
    }
}
struct Config {
    r: f64,
    slide: f64,
    rolling: f64,
    spin: f64,
    ball_e: f64,
    rail_e: f64,
    rails: Vec<Line>,
    drops: Vec<Line>,
}
#[derive(Clone)]
struct Ball {
    id: usize,
    p: V,
    z: f64,
    vz: f64,
    flying: bool,
    vel: V,
    omega: V,
    wz: f64,
    q: [f64; 4],
    gone: bool,
    falling: f64,
    last_sample: f64,
}
impl Ball {
    fn active(&self) -> bool {
        !self.gone
            && (self.flying
                || self.falling >= 0.0
                || self.vel.dot(self.vel) > 0.0
                || self.omega.dot(self.omega) > 0.0
                || self.wz != 0.0)
    }
    fn collidable(&self) -> bool {
        !self.gone && self.falling < 0.0
    }
    fn advance(&mut self, dt: f64, c: &Config) {
        if !self.active() || dt <= 0.0 {
            return;
        }
        self.p = self.p + self.vel * dt;
        if self.falling >= 0.0 {
            self.falling += dt;
            self.z = c.r - 0.5 * G * self.falling * self.falling;
            if self.z < -0.087 {
                self.gone = true;
            }
            return;
        }
        let [x, y, z, w] = self.q;
        let a = self.omega.x;
        let b = self.omega.y;
        let k = self.wz;
        let mag = (a * a + b * b + k * k).sqrt();
        if mag > 0.0 {
            let (s, co) = (0.5 * dt * mag).sin_cos();
            let f = s / mag;
            self.q = [
                co * x + f * (a * w + b * z - k * y),
                co * y + f * (b * w + k * x - a * z),
                co * z + f * (k * w + a * y - b * x),
                co * w - f * (a * x + b * y + k * z),
            ];
        }
        if self.flying {
            self.z += self.vz * dt - 0.5 * G * dt * dt;
            self.vz -= G * dt;
            return;
        }
        let slip = self.vel + self.omega.perp() * c.r;
        let slip_speed = slip.len();
        let mut roll_time = dt;
        if slip_speed > 1e-8 {
            let slide_time = dt.min(slip_speed / (3.5 * c.slide * G));
            let impulse = slip * (-c.slide * G * slide_time / slip_speed);
            self.vel = self.vel + impulse;
            self.omega = self.omega - impulse.perp() * (2.5 / c.r);
            roll_time -= slide_time;
        }
        if roll_time > 1e-12 {
            let speed = self.vel.len();
            let new_speed = (speed - c.rolling * roll_time).max(0.0);
            self.vel = if new_speed < 0.0015 {
                V::default()
            } else {
                self.vel * (new_speed / speed)
            };
            self.omega = self.vel.perp() * (1.0 / c.r);
        }
        self.wz = self.wz.signum() * (self.wz.abs() - dt * c.spin).max(0.0);
    }
}
#[derive(Clone, Copy, PartialEq)]
enum Hit {
    AirBall(usize, usize),
    Land(usize),
    Ball(usize, usize),
    Rail(usize, usize),
    Pocket(usize, usize),
}
#[derive(Clone, Copy)]
struct Contact {
    hit: Hit,
    n: V,
    target: f64,
    impulse: f64,
}
struct Search {
    limit: f64,
    t: f64,
    hits: Vec<(Hit, V)>,
}
impl Search {
    fn add(&mut self, t: f64, hit: Hit, n: V) {
        if t < -GROUP_TIME || t > self.limit + EPS || t > self.t + GROUP_TIME {
            return;
        }
        let t = t.max(0.0).min(self.limit);
        if t < self.t - GROUP_TIME {
            self.hits.clear();
        }
        self.t = self.t.min(t);
        if self.hits.iter().any(|(h, nn)| {
            *h == hit
                || matches!((hit,*h),(Hit::Rail(i,_),Hit::Rail(j,_)) if i==j && nn.dot(n)>0.999999)
        }) {
            return;
        }
        self.hits.push((hit, n));
    }
}
/// Smallest approaching root of |p+v*t| = r. Handles touching without injecting separation energy.
fn circle_time(p: V, vel: V, r: f64, lim: f64) -> Option<f64> {
    let b = p.dot(vel);
    let a = vel.dot(vel);
    if b >= -REST_CONTACT_SPEED * r || a < 1e-18 {
        return None;
    }
    let c = p.dot(p) - r * r;
    if c <= 0.0 {
        return Some(0.0);
    }
    let d = b * b - a * c;
    if d <= (REST_CONTACT_SPEED * r).powi(2) {
        return None;
    }
    let t = c / (-b + d.sqrt());
    (t <= lim + EPS).then_some(t)
}
fn contacts(balls: &[Ball], c: &Config, search: &mut Search) {
    let limit = search.limit;
    for (i, a) in balls.iter().enumerate() {
        if !a.collidable() {
            continue;
        }
        if a.flying {
            search.add(flight::touchdown(a, c.r), Hit::Land(i), V::default());
        }
        for (j, b) in balls.iter().enumerate().skip(i + 1) {
            if !b.collidable() {
                continue;
            }
            if a.flying || b.flying {
                if let Some(t) = flight::impact(a, b, c.r, search.t + GROUP_TIME) {
                    search.add(t, Hit::AirBall(i, j), V::default());
                }
                continue;
            }
            let dp = b.p - a.p;
            let dv = b.vel - a.vel;
            if let Some(t) = circle_time(dp, dv, 2.0 * c.r, search.t + GROUP_TIME) {
                search.add(t, Hit::Ball(i, j), (dp + dv * t).unit());
            }
        }
        if a.flying {
            continue;
        }
        let speed = a.vel.len();
        if speed < EPS {
            continue;
        }
        for (j, l) in c.rails.iter().enumerate() {
            let delta = a.p - l.a;
            let dist = delta.dot(l.n);
            let normal_speed = a.vel.dot(l.n);
            if dist.abs() > c.r + speed * limit + EPS {
                continue;
            }
            let along = delta.dot(l.dir);
            if along < -c.r - speed * limit || along > l.length + c.r + speed * limit {
                continue;
            }
            if normal_speed < -REST_CONTACT_SPEED && dist >= -EPS {
                let t = ((c.r - dist) / normal_speed).max(0.0);
                let u = along + t * a.vel.dot(l.dir);
                if u >= 0.0 && u <= l.length {
                    search.add(t, Hit::Rail(i, j), l.n);
                }
            }
            for (end, left) in [(l.a, true), (l.b, false)] {
                if let Some(t) = circle_time(a.p - end, a.vel, c.r, search.t + GROUP_TIME) {
                    let d = a.p + a.vel * t - end;
                    let u = d.dot(l.dir);
                    if (left && u <= EPS) || (!left && u >= -EPS) {
                        search.add(t, Hit::Rail(i, j), d.unit());
                    }
                }
            }
        }
        for (j, line) in c.drops.iter().enumerate() {
            let span = line.b - line.a;
            let denom = a.vel.cross(span);
            if denom.abs() < EPS {
                continue;
            }
            let d = line.a - a.p;
            let t = d.cross(span) / denom;
            let u = d.cross(a.vel) / denom;
            if (0.0..=1.0).contains(&u) {
                search.add(t, Hit::Pocket(i, j), V::default());
            }
        }
    }
}
struct Output {
    data: Vec<f64>,
}
impl Output {
    fn pose(&mut self, t: f64, b: &mut Ball) {
        if (b.last_sample - t).abs() < 1e-11 {
            return;
        }
        b.last_sample = t;
        self.data.extend_from_slice(&[
            0.0,
            t,
            b.id as f64,
            b.p.x,
            b.p.y,
            b.z,
            b.q[0],
            b.q[1],
            b.q[2],
            b.q[3],
            u8::from(b.gone) as f64,
        ]);
    }
    fn event(&mut self, kind: u8, t: f64, id: usize, other: usize, p: V, speed: f64) {
        self.data.extend_from_slice(&[
            kind as f64,
            t,
            id as f64,
            other as f64,
            p.x,
            p.y,
            speed,
            0.0,
            0.0,
            0.0,
            0.0,
        ]);
    }
}
fn normal_speed(hit: Hit, n: V, balls: &[Ball]) -> f64 {
    match hit {
        Hit::Ball(i, j) => (balls[j].vel - balls[i].vel).dot(n),
        Hit::Rail(i, _) => balls[i].vel.dot(n),
        _ => 0.0,
    }
}
fn resolve(hits: &[(Hit, V)], balls: &mut [Ball], c: &Config, t: f64, out: &mut Output) {
    let mut group = Vec::with_capacity(hits.len());
    for &(hit, n) in hits {
        match hit {
            Hit::Land(i) => {
                let b = &mut balls[i];
                out.pose(t, b);
                if b.vz < -0.16 {
                    out.event(6, t, b.id, 0, b.p, -b.vz);
                }
                flight::land(b, c.r);
                continue;
            }
            Hit::AirBall(i, j) => {
                let (head, tail) = balls.split_at_mut(j);
                let (a, b) = (&mut head[i], &mut tail[0]);
                out.pose(t, a);
                out.pose(t, b);
                let speed = flight::collide(a, b, c.r, c.ball_e);
                if speed > REST_CONTACT_SPEED {
                    out.event(2, t, a.id, b.id, a.p, speed);
                }
                continue;
            }
            _ => {}
        }
        let (i, j) = match hit {
            Hit::Ball(i, j) | Hit::Rail(i, j) | Hit::Pocket(i, j) => (i, j),
            _ => unreachable!(),
        };
        if !balls[i].collidable() {
            continue;
        }
        let approach = (-normal_speed(hit, n, balls)).max(0.0);
        let e = match hit {
            Hit::AirBall(..) | Hit::Land(..) => unreachable!(),
            Hit::Ball(_, _) => {
                out.pose(t, &mut balls[j]);
                c.ball_e
            }
            Hit::Rail(_, _) => {
                let loss = if c.rails[j].jaw { 0.11 } else { 0.0 };
                (c.rail_e - loss - approach * 0.009).max(0.5)
            }
            Hit::Pocket(_, _) => {
                let b = &mut balls[i];
                out.pose(t, b);
                out.event(4, t, b.id, j, b.p, b.vel.len());
                b.falling = 0.0;
                // The unsupported ball drops behind the shelf. The narrow throat limits horizontal travel.
                b.vel = b.vel.unit() * b.vel.len().min(0.18);
                continue;
            }
        };
        out.pose(t, &mut balls[i]);
        if approach > 0.0 {
            let other = if matches!(hit, Hit::Ball(..)) {
                balls[j].id
            } else {
                j
            };
            if approach > 1e-7 {
                out.event(
                    if matches!(hit, Hit::Ball(..)) { 2 } else { 3 },
                    t,
                    balls[i].id,
                    other,
                    balls[i].p,
                    approach,
                );
            }
            group.push(Contact {
                hit,
                n,
                target: e * approach,
                impulse: 0.0,
            });
        }
    }
    // Solve all simultaneous restitution constraints before applying bounded contact friction.
    for _ in 0..32 {
        let mut residual: f64 = 0.0;
        for con in &mut group {
            let diff = con.target - normal_speed(con.hit, con.n, balls);
            let inv_mass = if matches!(con.hit, Hit::Ball(..)) {
                2.0
            } else {
                1.0
            };
            let next = (con.impulse + diff / inv_mass).max(0.0);
            let j = next - con.impulse;
            con.impulse = next;
            residual = residual.max(j.abs());
            match con.hit {
                Hit::Ball(i, k) => {
                    balls[i].vel = balls[i].vel - con.n * j;
                    balls[k].vel = balls[k].vel + con.n * j;
                }
                Hit::Rail(i, _) => balls[i].vel = balls[i].vel + con.n * j,
                _ => {}
            }
        }
        if residual < 1e-10 {
            break;
        }
    }
    // Evaluate slip from the same post-normal snapshot for every member of a simultaneous group.
    let mut delta = [(V::default(), 0.0); 22];
    for con in group {
        let tangent = con.n.perp();
        match con.hit {
            Hit::Ball(i, j) => {
                let slip =
                    (balls[j].vel - balls[i].vel).dot(tangent) - c.r * (balls[j].wz + balls[i].wz);
                let cap = 0.045 * con.impulse;
                let jt = (-slip / 7.0).clamp(-cap, cap);
                delta[i].0 = delta[i].0 - tangent * jt;
                delta[j].0 = delta[j].0 + tangent * jt;
                delta[i].1 -= 2.5 * jt / c.r;
                delta[j].1 -= 2.5 * jt / c.r;
            }
            Hit::Rail(i, _) => {
                let b = &mut balls[i];
                let slip = b.vel.dot(tangent) - c.r * b.wz;
                let cap = 0.165 * con.impulse;
                let jt = (-slip / 3.5).clamp(-cap, cap);
                delta[i].0 = delta[i].0 + tangent * jt;
                delta[i].1 -= 2.5 * jt / c.r;
            }
            _ => {}
        }
    }
    for (b, (velocity, spin)) in balls.iter_mut().zip(delta) {
        b.vel = b.vel + velocity;
        b.wz += spin;
    }
}
fn solve(input: &[f64]) -> Result<Vec<f64>, i32> {
    if input.len() < 14 || input.iter().any(|x| !x.is_finite()) {
        return Err(1);
    }
    let n = input[0] as usize;
    let rails = input[1] as usize;
    let drops = input[2] as usize;
    let r = input[3];
    if !(1..=22).contains(&n)
        || rails > 100
        || drops != 6
        || !(0.02..=0.04).contains(&r)
        || !(0..=1)
            .contains(&(input.len() as isize - (13 + rails * 5 + drops * 4 + n * 8) as isize))
    {
        return Err(1);
    }
    let mut c = Config {
        r,
        slide: input[4],
        rolling: input[5],
        spin: input[6],
        ball_e: input[7],
        rail_e: input[8],
        rails: Vec::new(),
        drops: Vec::new(),
    };
    let (angle, speed, side, top) = (input[9], input[10], input[11], input[12]);
    if speed <= 0.0 || speed > 6.5 || side * side + top * top > 1.00000001 {
        return Err(1);
    }
    let elevation = if input.len() == 14 + rails * 5 + drops * 4 + n * 8 {
        input[input.len() - 1]
    } else {
        0.0
    };
    if elevation != 0.0
        && (!(0.52..=1.05).contains(&elevation)
            || (r - 0.028575).abs() > 1e-7
            || side != 0.0
            || top != 0.0)
    {
        return Err(1);
    }
    let mut data = input[13..].iter().copied();
    let mut read = || data.next().unwrap();
    for _ in 0..rails {
        let a = v(read(), read());
        let b = v(read(), read());
        c.rails.push(Line::new(a, b, read() != 0.0));
    }
    for _ in 0..drops {
        let a = v(read(), read());
        let b = v(read(), read());
        c.drops.push(Line::new(a, b, false));
    }
    let mut balls = Vec::with_capacity(n);
    for _ in 0..n {
        let id = read() as usize;
        let p = v(read(), read());
        let gone = read() != 0.0;
        let q = [read(), read(), read(), read()];
        balls.push(Ball {
            id,
            p,
            z: if gone { -0.09 } else { r },
            vz: 0.0,
            flying: false,
            vel: V::default(),
            omega: V::default(),
            wz: 0.0,
            q,
            gone,
            falling: -1.0,
            last_sample: -1.0,
        });
    }
    if balls[0].id != 0 || balls[0].gone {
        return Err(1);
    }
    let mut out = Output {
        data: Vec::with_capacity(4096),
    };
    let (sin, cos) = angle.sin_cos();
    let dir = v(-sin, cos);
    // Level cue, equal-mass-scale momentum transfer, with increasing offset spending more energy on spin.
    let launch = speed * 1.43 / (1.0 + 0.35 * (top * top + side * side));
    let cue = &mut balls[0];
    cue.vel = dir * launch;
    cue.omega = dir.perp() * (1.45 * top * launch / r);
    cue.wz = 1.45 * side * launch / r;
    if elevation > 0.0 {
        cue.flying = true;
        cue.vz = flight::BED_RESTITUTION * launch * elevation.sin();
        cue.vel = dir * (launch * elevation.cos());
    }
    out.event(1, 0.0, cue.id, 0, cue.p, launch);
    for b in &mut balls {
        out.pose(0.0, b);
    }
    let mut search = Search {
        limit: 0.0,
        t: 0.0,
        hits: Vec::with_capacity(16),
    };
    let mut now = 0.0;
    let mut step = 0;
    while balls.iter().any(Ball::active) {
        step += 1;
        if step > 20000 || out.data.len() > 4400000 {
            return Err(2);
        }
        let mut left = DT;
        let mut substeps = 0;
        while left > 1e-10 {
            substeps += 1;
            if substeps > 128 {
                let mut detail = vec![now, step as f64, left];
                for &(h, n) in &search.hits {
                    let (kind, i, j) = match h {
                        Hit::AirBall(i, j) => (2, i, j),
                        Hit::Land(i) => (6, i, 0),
                        Hit::Ball(i, j) => (2, i, j),
                        Hit::Rail(i, j) => (3, i, j),
                        Hit::Pocket(i, j) => (4, i, j),
                    };
                    detail.extend_from_slice(&[
                        kind as f64,
                        i as f64,
                        j as f64,
                        normal_speed(h, n, &balls),
                    ]);
                }
                OUTPUT.with(|buffer| *buffer.borrow_mut() = detail);
                return Err(3);
            }
            search.limit = left;
            search.t = left;
            search.hits.clear();
            contacts(&balls, &c, &mut search);
            let elapsed = search.t;
            now += elapsed;
            left -= elapsed;
            for b in &mut balls {
                let active = b.active();
                b.advance(elapsed, &c);
                // Elevated practice only admits flights contained inside the cushion noses.
                if b.flying && (b.p.x.abs() > 0.635 - r || b.p.y.abs() > 1.270 - r) {
                    return Err(4);
                }

                if active && !b.active() {
                    out.pose(now, b);
                }
            }
            if !search.hits.is_empty() {
                resolve(&search.hits, &mut balls, &c, now, &mut out);
            }
        }
        for b in &mut balls {
            if b.active()
                && (step % 4 == 0 || (now - b.last_sample) * (b.omega.len() + b.wz.abs()) > 2.0)
            {
                out.pose(now, b);
            }
        }
    }
    for b in &mut balls {
        out.pose(now, b);
    }
    out.event(5, now, 0, 0, balls[0].p, 0.0);
    debug_assert_eq!(out.data.len() % RECORD, 0);
    if out.data.iter().any(|x| !x.is_finite()) {
        return Err(2);
    }
    Ok(out.data)
}
// Each WebAssembly instance is confined to one worker and holds at most one solve's data.
use std::cell::RefCell;
thread_local! { static INPUT:RefCell<[f64;INPUT_CAP]>=const {RefCell::new([0.0;INPUT_CAP])}; static OUTPUT:RefCell<Vec<f64>>=const {RefCell::new(Vec::new())}; }
#[no_mangle]
pub extern "C" fn input_ptr() -> *mut f64 {
    INPUT.with(|x| x.borrow_mut().as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn output_ptr() -> *const f64 {
    OUTPUT.with(|x| x.borrow().as_ptr())
}
#[no_mangle]
pub extern "C" fn simulate(len: usize) -> i32 {
    if len > INPUT_CAP {
        return -1;
    }
    match INPUT.with(|x| solve(&x.borrow()[..len])) {
        Ok(data) => {
            let n = data.len();
            OUTPUT.with(|v| *v.borrow_mut() = data);
            n as i32
        }
        Err(code) => -code,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn pool() -> Config {
        Config {
            r: 0.028575,
            slide: 0.205,
            rolling: 0.20,
            spin: 28.0,
            ball_e: 0.955,
            rail_e: 0.81,
            rails: vec![],
            drops: vec![],
        }
    }
    fn stationary() -> Ball {
        Ball {
            id: 0,
            flying: false,
            vz: 0.,
            p: v(0., 0.),
            z: 0.028575,
            vel: v(0., 0.),
            omega: v(0., 0.),
            wz: 0.,
            q: [0., 0., 0., 1.],
            gone: false,
            falling: -1.,
            last_sample: -1.,
        }
    }
    #[test]
    fn cloth_impulse_creates_natural_roll_and_dissipates_energy() {
        let c = pool();
        let mut b = stationary();
        b.vel = v(0., 2.);
        let sliding_time = 2. / (3.5 * c.slide * G);
        b.advance(sliding_time, &c);
        assert!((b.vel.y - 10. / 7.).abs() < 1e-10);
        assert!((b.vel + b.omega.perp() * c.r).len() < 1e-10);
        b.advance(0.1, &c);
        assert!((b.vel.y - (10. / 7. - 0.1 * c.rolling)).abs() < 1e-9);
    }
    #[test]
    fn swept_contact_finds_fast_glancing_hit_and_ignores_separation() {
        let r = 0.05715;
        let p = v(r - 0.00001, 0.13);
        let vel = v(0., -9.);
        let t = circle_time(p, vel, r, 0.02).unwrap();
        assert!(((p + vel * t).len() - r).abs() < 1e-12);
        assert!(circle_time(v(0., r), v(0., 1.), r, 1.).is_none());
    }
    #[test]
    fn simultaneous_symmetric_contacts_keep_zero_lateral_impulse() {
        let c = pool();
        let mut balls = vec![stationary(), stationary(), stationary()];
        balls[0].vel = v(0., 1.);
        balls[1].id = 1;
        balls[2].id = 2;
        let ny = 3f64.sqrt() / 2.;
        resolve(
            &[
                (Hit::Ball(0, 1), v(-0.5, ny)),
                (Hit::Ball(0, 2), v(0.5, ny)),
            ],
            &mut balls,
            &c,
            0.,
            &mut Output { data: vec![] },
        );
        let total = balls.iter().fold(V::default(), |p, b| p + b.vel);
        assert!(total.x.abs() < 1e-10 && (total.y - 1.).abs() < 1e-10);
        assert!(balls[0].vel.x.abs() < 0.003);
        let energy = balls
            .iter()
            .map(|b| b.vel.dot(b.vel) + 0.4 * c.r * c.r * b.wz * b.wz)
            .sum::<f64>();
        assert!(energy <= 1.000001);
    }
}
