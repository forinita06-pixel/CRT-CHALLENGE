# frozen_string_literal: true

$LOAD_PATH.unshift(File.expand_path('../server', __dir__))
require 'base64'
require 'json'
require 'net/http'
require 'open3'
require 'securerandom'
require 'socket'
require 'app'

def assert(cond, msg)
  raise "EXPANSION ASSERTION FAILED: #{msg}" unless cond
end

class ExpansionWsClient
  def initialize(port)
    @socket = TCPSocket.new('127.0.0.1', port)
    @messages = []
    @mutex = Mutex.new
    @closed = false
    key = Base64.strict_encode64(SecureRandom.random_bytes(16))
    @socket.write("GET /ws HTTP/1.1\r\nHost: 127.0.0.1:#{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: #{key}\r\nSec-WebSocket-Version: 13\r\n\r\n")
    head = +''
    while (line = @socket.gets("\n"))
      head << line
      break if line == "\r\n" || line == "\n"
    end
    raise "Handshake fallido: #{head}" unless head.include?('101 Switching Protocols')

    @reader = Thread.new { read_loop }
  end

  def send_json(obj)
    bytes = JSON.generate(obj).b
    len = bytes.bytesize
    mask = SecureRandom.random_bytes(4).bytes
    header = [0x81]
    if len < 126
      header << (0x80 | len)
    else
      header << (0x80 | 126)
      header.concat([len].pack('n').bytes)
    end
    masked = bytes.bytes.each_with_index.map { |b, i| b ^ mask[i & 3] }.pack('C*')
    @socket.write(header.pack('C*') + mask.pack('C*') + masked)
    @socket.flush
  end

  def wait_for(timeout_s = 5.0)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + timeout_s
    loop do
      @mutex.synchronize do
        idx = @messages.index { |m| yield(m) }
        return @messages.delete_at(idx) if idx
      end
      raise 'Timeout esperando mensaje WS' if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

      sleep 0.02
    end
  end

  def close
    @closed = true
    @socket.close unless @socket.closed?
    @reader&.join(1)
  rescue StandardError
    nil
  end

  private

  def read_exact(n)
    return ''.b if n.zero?

    buf = +''.b
    buf << @socket.readpartial(n - buf.bytesize) while buf.bytesize < n
    buf
  rescue StandardError
    nil
  end

  def read_loop
    until @closed
      h = read_exact(2)
      break unless h

      b1, b2 = h.unpack('CC')
      opcode = b1 & 0x0F
      len = b2 & 0x7F
      len = read_exact(2).unpack1('n') if len == 126
      len = read_exact(8).unpack1('Q>') if len == 127
      payload = read_exact(len)
      break unless payload

      if opcode == 0x1
        msg = JSON.parse(payload.force_encoding('UTF-8'))
        @mutex.synchronize { @messages << msg }
      elsif opcode == 0x8
        break
      end
    end
  end
end

puts '=== Pruebas de ampliación: 4 circuitos, campeonato, clasificaciones y estadísticas ==='

# 1. Verificar sintaxis JS en JavaScriptCore y conducción completa en los 4 circuitos
js_check = <<~JS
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

  function assert(cond, msg) { if (!cond) throw new Error(msg); }

  var ids = ["montmelo", "redbullring", "monaco", "spa"];
  assert(globalThis.CRT.CIRCUITS.length === 4, "Debe haber 4 circuitos");
  ids.forEach(function(id) {
    var svg = globalThis.CRT.Track.renderPreviewSvg(id);
    assert(svg.indexOf("<svg") === 0 && svg.indexOf("</svg>") > 0, "Preview SVG invalida para " + id);
    var track = new globalThis.CRT.Track(id);
    var car = new globalThis.CRT.CarPhysics(track, "green", 0);
    var sess = new globalThis.CRT.RaceSession(track, car);
    sess.startPractice(0);
    var tMs = 0;
    for (var step = 0; step < 6000; step++) {
      tMs += 1000 / 60;
      var target = track.sampleAtS(car.lastProjection.s + 130);
      var desired = Math.atan2(target.y - car.y, target.x - car.x);
      var diff = desired - car.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      var sr = car.step({
        accelerate: true,
        brake: Math.abs(diff) > 0.65 && car.speed > 240,
        left: diff < -0.04,
        right: diff > 0.04
      }, 1/60, true);
      sess.updateAfterPhysicsStep(sr, tMs);
      if (sess.phase === "finished") break;
    }
    assert(sess.phase === "finished", "No finalizo carrera en " + id);
    assert(sess.lap1Valid && sess.lap2Valid, "Vueltas invalidas en " + id);
  });
  "4 circuitos conducidos y validados OK";
JS

js_out, js_err, js_status = Open3.capture3('osascript', '-l', 'JavaScript', stdin_data: js_check)
assert(js_status.success?, "JS 4-circuit test failed: #{js_err}")
puts "  ✓ #{js_out.strip}"

# 2. Probar Campeonato completo (4 circuitos, 25/18/15 pts), Cambio de circuito sin salir y APIs
ENV['PORT'] = '0'
ENV['HOST'] = '127.0.0.1'
ENV['ROOM_START_WAIT_SECONDS'] = '1'
ENV['FINISH_GRACE_SECONDS'] = '2'
ENV['RATE_LIMIT_CREATE_MAX'] = '30'
ENV['RATE_LIMIT_JOIN_MAX'] = '50'
ENV['RATE_LIMIT_NICKNAME_MAX'] = '50'

test_db = "/tmp/crt_expansion_#{Process.pid}.db"
File.delete(test_db) if File.exist?(test_db)

cfg = CRT::Config.new(root_dir: File.expand_path('..', __dir__), env_file: '/nonexistent')
storage = CRT::SqliteStorage.new(test_db)
app = CRT::Application.new(config: cfg, storage: storage)
app.start(background: true)
port = app.server.port

clients = []
begin
  # 2A. Crear sala en modo Campeonato
  c1 = ExpansionWsClient.new(port); clients << c1; c1.wait_for { |m| m['type'] == 'welcome' }
  c2 = ExpansionWsClient.new(port); clients << c2; c2.wait_for { |m| m['type'] == 'welcome' }
  c3 = ExpansionWsClient.new(port); clients << c3; c3.wait_for { |m| m['type'] == 'welcome' }

  c1.send_json({ type: 'create_room', nickname: 'AnaChamp', mode: 'championship' })
  j1 = c1.wait_for { |m| m['type'] == 'joined_room' }
  code = j1['roomCode']
  assert(j1['room']['mode'] == 'championship', 'Debe iniciar en modo championship')
  assert(j1['room']['circuitId'] == 'montmelo', 'Primer circuito del campeonato debe ser montmelo')

  c2.send_json({ type: 'join_room', roomCode: code, nickname: 'LuisChamp' })
  c2.wait_for { |m| m['type'] == 'joined_room' }
  c3.send_json({ type: 'join_room', roomCode: code, nickname: 'SaraChamp' })
  c3.wait_for { |m| m['type'] == 'joined_room' }

  room_obj = app.room_manager.instance_variable_get(:@rooms)[code]

  expected_order = %w[montmelo redbullring monaco spa]
  expected_order.each_with_index do |expected_cid, round_idx|
    [c1, c2, c3].each { |cl| cl.wait_for(9.0) { |m| m['type'] == 'race_go' } }
    assert(room_obj.circuit_id == expected_cid, "Ronda #{round_idx + 1}: esperado #{expected_cid}, obtenido #{room_obj.circuit_id}")

    # Simular finalización con tiempos válidos en servidor (Ana 1.ª, Luis 2.º, Sara 3.ª)
    room_obj.instance_variable_get(:@mutex).synchronize do
      room_obj.players[0][:lap1_valid] = true; room_obj.players[0][:lap1_ms] = 18_500 + round_idx * 100
      room_obj.players[0][:best_lap_ms] = 18_500 + round_idx * 100; room_obj.players[0][:valid_laps_count] = 1
      room_obj.players[0][:lap_phase] = 'finished'

      room_obj.players[1][:lap1_valid] = true; room_obj.players[1][:lap1_ms] = 19_200 + round_idx * 100
      room_obj.players[1][:best_lap_ms] = 19_200 + round_idx * 100; room_obj.players[1][:valid_laps_count] = 1
      room_obj.players[1][:lap_phase] = 'finished'

      room_obj.players[2][:lap1_valid] = true; room_obj.players[2][:lap1_ms] = 20_100 + round_idx * 100
      room_obj.players[2][:best_lap_ms] = 20_100 + round_idx * 100; room_obj.players[2][:valid_laps_count] = 1
      room_obj.players[2][:lap_phase] = 'finished'
    end

    podium_msg = c1.wait_for(3.0) { |m| m['type'] == 'podium_final' }
    c2.wait_for(3.0) { |m| m['type'] == 'podium_final' }
    c3.wait_for(3.0) { |m| m['type'] == 'podium_final' }

    champ = podium_msg['room']['championship']
    assert(champ['roundIndex'] == round_idx + 1, 'roundIndex incorrecto')
    expected_ana_pts = 25 * (round_idx + 1)
    expected_luis_pts = 18 * (round_idx + 1)
    expected_sara_pts = 15 * (round_idx + 1)
    assert(champ['standings'][0]['points'] == expected_ana_pts, "Puntos 1.º esperados #{expected_ana_pts}, got #{champ['standings'][0]['points']}")
    assert(champ['standings'][1]['points'] == expected_luis_pts, "Puntos 2.º esperados #{expected_luis_pts}")
    assert(champ['standings'][2]['points'] == expected_sara_pts, "Puntos 3.º esperados #{expected_sara_pts}")

    if round_idx < 3
      assert(!champ['finished'], 'Campeonato no debe terminar antes de la ronda 4')
      [c1, c2, c3].each { |cl| cl.send_json({ type: 'request_next_championship_race' }) }
      [c1, c2, c3].each { |cl| cl.wait_for(3.0) { |m| m['type'] == 'rematch_started' } }
    else
      assert(champ['finished'], 'Campeonato debe finalizar tras Spa')
      assert(champ['standings'][0]['nickname'] == 'AnaChamp' && champ['standings'][0]['points'] == 100, 'Ganador absoluto incorrecto')
    end
  end
  puts '  ✓ Campeonato completo (Montmeló → Red Bull Ring → Mónaco → Spa) y puntuación 25/18/15 validados'

  # 2B. Cambiar de circuito sin abandonar la sala
  [c1, c2, c3].each { |cl| cl.send_json({ type: 'request_change_circuit', circuitId: 'monaco', mode: 'single' }) }
  rm = c1.wait_for(3.0) { |m| m['type'] == 'rematch_started' }
  assert(rm['room']['mode'] == 'single' && rm['room']['circuitId'] == 'monaco', 'Cambio de circuito sin salir de sala falló')
  puts '  ✓ Cambio de circuito sin abandonar la sala validado'

  # 2C. Verificar endpoints HTTP nuevos: /api/circuits, /api/leaderboards, /api/stats
  res_c = Net::HTTP.get_response(URI("http://127.0.0.1:#{port}/api/circuits"))
  assert(res_c.code == '200', '/api/circuits falló')
  data_c = JSON.parse(res_c.body)
  assert(data_c['circuits'].length == 4, 'Deben devolverse 4 circuitos en /api/circuits')
  assert(data_c['circuits'].all? { |c| c['record'] && c['dailyTop3'].length == 3 && c['historicalTop3'].length == 3 }, 'Todos los circuitos deben tener récord y tops tras el campeonato')

  res_l = Net::HTTP.get_response(URI("http://127.0.0.1:#{port}/api/leaderboards?circuit=spa"))
  assert(res_l.code == '200', '/api/leaderboards falló')
  data_l = JSON.parse(res_l.body)
  assert(data_l['dailyGlobalTop3'].length == 3, 'Podio diario global debe mantenerse')
  assert(data_l['globalHistoricalTop'].length >= 10, 'Clasificación global histórica debe incluir tiempos')
  assert(data_l['history'].length == 3 && data_l['history'].all? { |h| h['circuitId'] == 'spa' }, 'Filtro de historial por circuito falló')

  res_s = Net::HTTP.get_response(URI("http://127.0.0.1:#{port}/api/stats"))
  assert(res_s.code == '200', '/api/stats falló')
  data_s = JSON.parse(res_s.body)
  assert(data_s['totalRaces'] == 4, "totalRaces esperado 4, got #{data_s['totalRaces']}")
  assert(data_s['totalPlayers'] == 12, "totalPlayers esperado 12, got #{data_s['totalPlayers']}")
  assert(data_s['championshipHistory'].length == 1, 'Debe constar 1 campeonato en el historial')
  assert(data_s['circuitRecords'].length == 4, 'Deben existir 4 récords de circuito')
  puts '  ✓ APIs /api/circuits, /api/leaderboards y /api/stats verificadas'
ensure
  clients.each(&:close)
  app.stop
  File.delete(test_db) if File.exist?(test_db)
end

puts 'Todas las pruebas de ampliación pasaron correctamente.'
