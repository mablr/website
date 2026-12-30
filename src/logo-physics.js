import { Body, ConvexPolyhedron, Plane, PointToPointConstraint, Vec3, World } from 'cannon-es';
import { halfThickness } from './logo-math.js';
import shape from './logo-shape.json' with { type: 'json' };

export const STEP = 1 / 120;

const RESTITUTION = 0.82;
const MAX_SPEED = 8;
const MAX_SPIN = 18;
const WALL_SLACK = 0.08;

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

function limitLength(vector, limit) {
  const length = vector.length();
  if (length > limit) vector.scale(limit / length, vector);
}

function createBody() {
  // Only infinite page walls collide with this body. A convex envelope preserves
  // the silhouette's extreme contact points without filling the rendered notch.
  const n = shape.hull.length;
  const ring = Array.from({ length: n }, (_, i) => i);
  const vertices = [-halfThickness, halfThickness].flatMap(z => shape.hull.map(([x, y]) => new Vec3(x, y, z)));
  const faces = [
    ring.toReversed(),
    ring.map(i => n + i),
    ...ring.map(i => [i, (i + 1) % n, (i + 1) % n + n, i + n]),
  ];
  const body = new Body({
    mass: 1,
    shape: new ConvexPolyhedron({ vertices, faces }),
    linearDamping: 0,
    angularDamping: 0,
    linearFactor: new Vec3(1, 1, 0),
    sleepSpeedLimit: 0.008,
    sleepTimeLimit: 0.6,
  });
  // Approximate the rounded body as a uniform solid silhouette centered on its
  // area centroid, rather than using the collision envelope's bounding box.
  const { varianceX, varianceY } = shape;
  const varianceZ = (2 * halfThickness) ** 2 / 12;
  body.inertia.set(varianceY + varianceZ, varianceX + varianceZ, varianceX + varianceY);
  body.invInertia.set(1 / body.inertia.x, 1 / body.inertia.y, 1 / body.inertia.z);
  body.updateInertiaWorld(true);
  return { body, vertices };
}

export function createPhysics(width, height) {
  const world = new World({ allowSleep: true });
  world.solver.iterations = 20;
  world.solver.tolerance = 1e-8;
  Object.assign(world.defaultContactMaterial, {
    friction: 0.12,
    restitution: RESTITUTION,
    contactEquationStiffness: 1e8,
    contactEquationRelaxation: 4,
  });

  const { body, vertices } = createBody();
  const cursor = new Body({ mass: 0, type: Body.KINEMATIC, collisionFilterGroup: 0, collisionFilterMask: 0 });
  // Left, right, bottom and top planes, each facing the page.
  const walls = [[0, 1], [0, -1], [-1, 0], [1, 0]].map(([x, y]) => {
    const wall = new Body({ mass: 0, shape: new Plane() });
    wall.quaternion.setFromEuler(x * Math.PI / 2, y * Math.PI / 2, 0);
    return wall;
  });
  [body, cursor, ...walls].forEach(item => world.addBody(item));

  let joint = null;
  let halfWidth, halfHeight;

  // Rendering interpolates from the previous step. After a jump there is none.
  function skipInterpolation() {
    body.previousPosition.copy(body.position);
    body.previousQuaternion.copy(body.quaternion);
  }

  // Safety projection for viewport shrink and very fast pointer motion. Normal
  // wall response (including contact torque) is handled by the impulse solver.
  function contain(slack = 0) {
    body.updateAABB();
    const { lowerBound, upperBound } = body.aabb;
    for (const [axis, limit] of [['x', halfWidth], ['y', halfHeight]]) {
      const below = -limit - lowerBound[axis];
      const above = upperBound[axis] - limit;
      if (below > slack) {
        body.position[axis] += below;
        if (body.velocity[axis] < 0) body.velocity[axis] *= -RESTITUTION;
      } else if (above > slack) {
        body.position[axis] -= above;
        if (body.velocity[axis] > 0) body.velocity[axis] *= -RESTITUTION;
      }
    }
    body.aabbNeedsUpdate = true;
  }

  function resize(newWidth, newHeight) {
    halfWidth = newWidth / 2;
    halfHeight = newHeight / 2;
    const [left, right, bottom, top] = walls;
    left.position.x = -halfWidth;
    right.position.x = halfWidth;
    bottom.position.y = -halfHeight;
    top.position.y = halfHeight;
    walls.forEach(wall => { wall.aabbNeedsUpdate = true; });
    contain();
    skipInterpolation();
  }

  function release() {
    if (joint) world.removeConstraint(joint);
    joint = null;
  }

  function grab(point) {
    release();
    body.wakeUp();
    body.updateInertiaWorld(true);
    cursor.position.copy(point);
    joint = new PointToPointConstraint(body, body.pointToLocalFrame(cursor.position), cursor, new Vec3(), 70);
    joint.collideConnected = false;
    joint.equations.forEach(equation => equation.setSpookParams(1800, 5, STEP));
    world.addConstraint(joint);
  }

  function move({ x, y, z }) {
    cursor.position.set(clamp(x, halfWidth), clamp(y, halfHeight), z);
    body.wakeUp();
  }

  function push(x, y) {
    body.wakeUp();
    body.updateInertiaWorld(true);
    body.velocity.x += x;
    body.velocity.y += y;
  }

  function step() {
    // Limit pathological pointer teleports before integration, not normal throws.
    limitLength(body.velocity, MAX_SPEED);
    limitLength(body.angularVelocity, MAX_SPIN);
    world.step(STEP);
    body.position.z = 0;
    body.velocity.z = 0;
    contain(WALL_SLACK);
  }

  function setPose(position, quaternion) {
    body.position.copy(position);
    body.quaternion.copy(quaternion);
    body.aabbNeedsUpdate = true;
    skipInterpolation();
  }

  /** Rest at a position, square to the camera to preserve the original silhouette. */
  function reset(x, y) {
    release();
    body.position.set(x, y, 0);
    body.quaternion.setFromEuler(0, 0, shape.angle);
    body.velocity.setZero();
    body.angularVelocity.setZero();
    body.force.setZero();
    body.torque.setZero();
    body.updateInertiaWorld(true);
    body.sleep();
    contain();
    skipInterpolation();
  }

  resize(width, height);
  reset(0, 0);
  return {
    world, body, vertices, resize, grab, move, push, release, step, setPose, reset,
    get dragging() { return joint !== null; },
    get sleeping() { return body.sleepState === Body.SLEEPING; },
  };
}
