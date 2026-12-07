# frozen_string_literal: true

require 'open3'

puts '=== Ejecutando pruebas del motor frontend (físicas, vueltas, fantasma, desempates) ==='

js = <<~JS
  function readFile(p) {
    return $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null).js;
  }
  var root = "#{File.expand_path('..', __dir__)}";
  var globalThis = {};
  eval(readFile(root + "/public/js/ui/validation.js"));
  eval(readFile(root + "/public/js/engine/track.js"));
  eval(readFile(root + "/public/js/engine/physics.js"));
  eval(readFile(root + "/public/js/engine/ghost.js"));
  eval(readFile(root + "/public/js/engine/race-session.js"));

  function assert(cond, msg) {
    if (!cond) throw new Error("JS ASSERTION FAILED: " + msg);
  }

  // 1. Validación cliente
  assert(!globalThis.CRT.Validation.validateNicknameClient("").ok, "Empty nickname");
  assert(!globalThis.CRT.Validation.validateNicknameClient("<b>x</b>").ok, "HTML nickname");
  assert(globalThis.CRT.Validation.validateRoomCodeClient("crt28k").ok, "Valid room code");
  assert(!globalThis.CRT.Validation.validateRoomCodeClient("CRT01L").ok, "Confusing room code chars");

  // 2. Mismas prestaciones entre verde, azul y rojo
  var track = new globalThis.CRT.Track();
  var cars = ["green", "blue", "red"].map(function(c, i) {
    return new globalThis.CRT.CarPhysics(track, c, 0);
  });
  for (var f = 0; f < 90; f++) {
    cars.forEach(function(car) {
      car.step({ accelerate: true, brake: false, left: false, right: false }, 1/60, true);
    });
  }
  assert(Math.abs(cars[0].speed - cars[1].speed) < 1e-6, "Green vs Blue speed mismatch");
  assert(Math.abs(cars[1].speed - cars[2].speed) < 1e-6, "Blue vs Red speed mismatch");

  // 3. Frenado y marcha atrás reducida
  var testCar = cars[0];
  var preBrake = testCar.speed;
  for (var b = 0; b < 45; b++) {
    testCar.step({ accelerate: false, brake: true, left: false, right: false }, 1/60, true);
  }
  assert(testCar.speed < preBrake * 0.4, "Brake did not slow car significantly");
  for (var r = 0; r < 120; r++) {
    testCar.step({ accelerate: false, brake: true, left: false, right: false }, 1/60, true);
  }
  assert(testCar.forwardSpeed < 0 && Math.abs(testCar.forwardSpeed) <= 150, "Reverse speed capped");

  // 3b. Control por ruletita / joystick 360 grados (arriba, derecha, izquierda, abajo)
  var joyCar = new globalThis.CRT.CarPhysics(track, "blue", 0);
  var startAngle = joyCar.angle;
  for (var j = 0; j < 45; j++) {
    joyCar.step({ joystick: { active: true, dx: 0, dy: 1, magnitude: 1 } }, 1/60, true);
  }
  assert(joyCar.speed > 150, "Joystick must accelerate car");
  assert(joyCar.angle > startAngle + 0.5, "Joystick down/right must steer car clockwise (right)");

  for (var j2 = 0; j2 < 60; j2++) {
    joyCar.step({ joystick: null }, 1/60, true);
  }
  assert(joyCar.speed < 250, "Releasing joystick must decelerate car");

  // 4. Carrera completa: práctica -> vuelta 1 -> fantasma -> vuelta 2 -> fin
  var driver = new globalThis.CRT.CarPhysics(track, "green", 0);
  var sess = new globalThis.CRT.RaceSession(track, driver);
  sess.startPractice(0);
  var tMs = 0;
  for (var step = 0; step < 5000; step++) {
    tMs += 1000 / 60;
    var proj = driver.lastProjection;
    var target = track.sampleAtS(proj.s + 140);
    var desired = Math.atan2(target.y - driver.y, target.x - driver.x);
    var diff = desired - driver.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    var sr = driver.step({
      accelerate: true,
      brake: Math.abs(diff) > 0.65 && driver.speed > 260,
      left: diff < -0.05,
      right: diff > 0.05
    }, 1/60, true);
    sess.updateAfterPhysicsStep(sr, tMs);
    if (sess.phase === "lap2" && sess.currentLapMs > 3000 && sess.currentLapMs < 3100) {
      assert(sess.getGhostPose() !== null, "Ghost must exist during lap 2 after valid lap 1");
    }
    if (sess.phase === "finished") break;
  }
  assert(sess.phase === "finished", "Session did not finish");
  assert(sess.practiceCompleted && sess.lap1Valid && sess.lap2Valid, "Laps should all be valid");
  assert(sess.bestLapMs === Math.min(sess.lap1Ms, sess.lap2Ms), "Best lap must match fastest official lap");

  "JS Engine Tests OK (lap1=" + sess.lap1Ms + "ms, lap2=" + sess.lap2Ms + "ms)";
JS

stdout, stderr, status = Open3.capture3('osascript', '-l', 'JavaScript', stdin_data: js)
raise "JXA failed: #{stderr}" unless status.success?

puts "  ✓ #{stdout.strip}"
