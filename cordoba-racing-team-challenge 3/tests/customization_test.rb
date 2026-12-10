# frozen_string_literal: true

$LOAD_PATH.unshift(File.expand_path('../server', __dir__))
require 'base64'
require 'json'
require 'net/http'
require 'open3'
require 'securerandom'
require 'socket'
require 'tmpdir'
require 'app'

def assert(cond, msg)
  raise "CUSTOMIZATION ASSERTION FAILED: #{msg}" unless cond
end

class CustomWsClient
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

  def wait_for(timeout_s = 6.0)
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

puts '=== Pruebas de personalización del monoplaza ==='

# 1. Validación unitaria de CRT::Customization
r_ok = CRT::Customization.validate_and_sanitize({
  'bodyColor' => '#f59e0b',
  'number' => 42,
  'livery' => 'carbon',
  'helmet' => 'racing',
  'effect' => 'light_trail'
})
assert(r_ok[:ok], "Personalización válida rechazada: #{r_ok[:error]}")
assert(r_ok[:value][:body_color] == '#f59e0b', 'Color hex no normalizado')
assert(r_ok[:value][:number] == 42, 'Dorsal incorrecto')
assert(r_ok[:value][:livery] == 'carbon', 'Livery incorrecta')

# Dorsales fuera de rango
assert(!CRT::Customization.validate_and_sanitize({ 'bodyColor' => '#109339', 'number' => 0 })[:ok], 'Dorsal 0 debe rechazarse')
assert(!CRT::Customization.validate_and_sanitize({ 'bodyColor' => '#109339', 'number' => 1000 })[:ok], 'Dorsal 1000 debe rechazarse')

# Dorsal duplicado
r_dup = CRT::Customization.validate_and_sanitize(
  { 'bodyColor' => '#9333ea', 'number' => 42, 'livery' => 'modern', 'helmet' => 'white', 'effect' => 'none' },
  other_customizations: [r_ok[:value]],
  strict_conflicts: true
)
assert(!r_dup[:ok] && r_dup[:code] == 'duplicate_number', "Dorsal duplicado no detectado: #{r_dup.inspect}")

# Color demasiado parecido
r_sim = CRT::Customization.validate_and_sanitize(
  { 'bodyColor' => '#f2a110', 'number' => 77, 'livery' => 'modern', 'helmet' => 'white', 'effect' => 'none' },
  other_customizations: [r_ok[:value]],
  strict_conflicts: true
)
assert(!r_sim[:ok] && r_sim[:code] == 'similar_color', "Color parecido no detectado: #{r_sim.inspect}")
puts '  ✓ Validación unitaria de colores, dorsales (1..999), diseños y conflictos verificada'

# 2. Igualdad absoluta de físicas y cero persistencia local en cliente JS
js_check = <<~JS
  ObjC.import('Foundation');
  function readFile(p) {
    return $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null).js;
  }
  var root = "#{File.expand_path('..', __dir__)}";
  var globalThis = {};
  eval(readFile(root + "/public/js/ui/validation.js"));
  eval(readFile(root + "/public/js/engine/track.js"));
  eval(readFile(root + "/public/js/engine/physics.js"));
  eval(readFile(root + "/public/js/engine/car-sprites.js"));
  var stripComments = function(s) {
    return s.replace(/\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\//g, "");
  };
  var garageSrc = stripComments(readFile(root + "/public/js/ui/garage.js"));
  var spritesSrc = stripComments(readFile(root + "/public/js/engine/car-sprites.js"));

  if (/localStorage|sessionStorage|document\\.cookie/.test(garageSrc)) {
    throw new Error("garage.js no debe persistir en localStorage/cookies");
  }
  if (/localStorage|sessionStorage|document\\.cookie/.test(spritesSrc)) {
    throw new Error("car-sprites.js no debe persistir en localStorage/cookies");
  }

  var CRT = globalThis.CRT;
  if (!CRT.areColorsTooSimilar("#109339", "#149e3f")) {
    throw new Error("CRT.areColorsTooSimilar debe bloquear verdes casi idénticos");
  }
  if (CRT.areColorsTooSimilar("#109339", "#9333ea")) {
    throw new Error("CRT.areColorsTooSimilar no debe bloquear verde y morado");
  }

  // Verificar que las físicas son idénticas independientemente de la personalización
  var track = new CRT.Track("montmelo");
  var carA = new CRT.CarPhysics(track, "green", 0);
  var carB = new CRT.CarPhysics(track, "green", 0);
  carA.customization = { bodyColor: "#109339", number: 1, livery: "classic_crt", helmet: "crt_green", effect: "none" };
  carB.customization = { bodyColor: "#ec4899", number: 999, livery: "tech", helmet: "racing", effect: "soft_glow" };

  for (var i = 0; i < 120; i++) {
    var inp = { throttle: 1, brake: 0, steer: i > 60 ? 0.65 : 0 };
    carA.step(inp, 1 / 60, true);
    carB.step(inp, 1 / 60, true);
  }
  if (carA.x !== carB.x || carA.y !== carB.y || carA.speed !== carB.speed || carA.angle !== carB.angle) {
    throw new Error("Las físicas difieren según la personalización");
  }
  "JS_CUSTOM_OK";
JS

stdout, stderr, status = Open3.capture3('osascript', '-l', 'JavaScript', '-e', js_check)
assert(status.success? && stdout.include?('JS_CUSTOM_OK'), "Falló verificación JS: #{stderr} #{stdout}")
puts '  ✓ Físicas 100% idénticas independientemente de la personalización y cero persistencia local verificados'

# 3. Integración multijugador: conflictos, actualización simultánea, reconexión, campeonato y SQLite
Dir.mktmpdir('crt_custom_test_') do |tmpdir|
  db_path = File.join(tmpdir, 'custom.db')
  ENV['PORT'] = '0'
  ENV['HOST'] = '127.0.0.1'
  ENV['ROOM_START_WAIT_SECONDS'] = '1'
  ENV['FINISH_GRACE_SECONDS'] = '2'
  ENV['MIN_VALID_LAP_MS'] = '150'
  ENV['RATE_LIMIT_CREATE_MAX'] = '50'
  ENV['RATE_LIMIT_JOIN_MAX'] = '100'
  ENV['RATE_LIMIT_NICKNAME_MAX'] = '100'

  cfg = CRT::Config.new(root_dir: File.expand_path('..', __dir__), env_file: '/nonexistent')
  storage = CRT::SqliteStorage.new(db_path)
  app = CRT::Application.new(config: cfg, storage: storage)
  app.start(background: true)
  port = app.server.port

  clients = []
  begin
    c1 = CustomWsClient.new(port)
    c2 = CustomWsClient.new(port)
    c3 = CustomWsClient.new(port)
    clients.push(c1, c2, c3)
    [c1, c2, c3].each { |c| c.wait_for { |m| m['type'] == 'welcome' } }

    # Jugador 1 crea sala de campeonato con personalización propia (#77 naranja)
    c1.send_json({
      type: 'create_room',
      nickname: 'AlbaCRT',
      mode: 'championship',
      customization: {
        bodyColor: '#f97316',
        number: 77,
        livery: 'racing',
        helmet: 'black',
        effect: 'soft_glow'
      }
    })
    j1 = c1.wait_for { |m| m['type'] == 'joined_room' }
    code = j1['roomCode']
    tok1 = j1['playerToken']
    assert(j1['customization']['number'] == 77, 'Dorsal de J1 no conservado al crear sala')
    assert(j1['customization']['bodyColor'] == '#f97316', 'Color de J1 no conservado')
    assert(j1['room']['canCustomize'] == true, 'Debe poderse personalizar en sala de espera')

    # Jugador 2 intenta unirse con dorsal duplicado (#77) -> rechazado
    c2.send_json({
      type: 'join_room',
      roomCode: code,
      nickname: 'MarioCRT',
      customization: { bodyColor: '#06b6d4', number: 77, livery: 'modern', helmet: 'white', effect: 'none' }
    })
    err_dup = c2.wait_for { |m| m['type'] == 'error' }
    assert(err_dup['code'] == 'duplicate_number', "Esperado duplicate_number, recibido: #{err_dup.inspect}")

    # Jugador 2 intenta unirse con color casi idéntico (#fa7619) -> rechazado
    c2.send_json({
      type: 'join_room',
      roomCode: code,
      nickname: 'MarioCRT',
      customization: { bodyColor: '#fa7619', number: 88, livery: 'modern', helmet: 'white', effect: 'none' }
    })
    err_col = c2.wait_for { |m| m['type'] == 'error' }
    assert(err_col['code'] == 'similar_color', "Esperado similar_color, recibido: #{err_col.inspect}")

    # Jugador 2 se une con color contrastado (#06b6d4) y dorsal #88
    c2.send_json({
      type: 'join_room',
      roomCode: code,
      nickname: 'MarioCRT',
      customization: { bodyColor: '#06b6d4', number: 88, livery: 'carbon', helmet: 'blue', effect: 'light_trail' }
    })
    j2 = c2.wait_for { |m| m['type'] == 'joined_room' }
    assert(j2['customization']['number'] == 88, 'Dorsal de J2 incorrecto')

    # Personalización simultánea: J1 y J2 piden el mismo dorsal #123 a la vez
    t1 = Thread.new do
      c1.send_json({
        type: 'update_customization',
        customization: { bodyColor: '#f97316', number: 123, livery: 'racing', helmet: 'black', effect: 'soft_glow' }
      })
    end
    t2 = Thread.new do
      c2.send_json({
        type: 'update_customization',
        customization: { bodyColor: '#06b6d4', number: 123, livery: 'carbon', helmet: 'blue', effect: 'light_trail' }
      })
    end
    t1.join
    t2.join

    res1 = c1.wait_for { |m| %w[customization_updated customization_error].include?(m['type']) }
    res2 = c2.wait_for { |m| %w[customization_updated customization_error].include?(m['type']) }
    outcomes = [res1['type'], res2['type']].sort
    assert(outcomes == %w[customization_error customization_updated], "En actualización simultánea exacta, uno debe ganar y otro fallar: #{outcomes.inspect}")
    puts '  ✓ Conflictos de dorsal/color y personalización simultánea (thread-safe) verificados'

    # Jugador 1 fija dorsal #77 de nuevo para tener dorsales limpios (#77, #88, #333)
    c1.send_json({
      type: 'update_customization',
      customization: { bodyColor: '#f97316', number: 77, livery: 'tech', helmet: 'crt_green', effect: 'finish_flash' }
    })
    u1 = c1.wait_for { |m| m['type'] == 'customization_updated' }
    assert(u1['customization']['number'] == 77 && u1['customization']['livery'] == 'tech', 'Actualización de J1 falló')

    # Jugador 2 fija #88
    c2.send_json({
      type: 'update_customization',
      customization: { bodyColor: '#06b6d4', number: 88, livery: 'carbon', helmet: 'blue', effect: 'light_trail' }
    })
    c2.wait_for { |m| m['type'] == 'customization_updated' }

    # Jugador 3 se une con #333 morado (#9333ea) -> dispara inicio de campeonato (4 rondas)
    c3.send_json({
      type: 'join_room',
      roomCode: code,
      nickname: 'LuciaCRT',
      customization: { bodyColor: '#9333ea', number: 333, livery: 'modern', helmet: 'red', effect: 'none' }
    })
    j3 = c3.wait_for { |m| m['type'] == 'joined_room' }
    assert(j3['customization']['number'] == 333, 'Dorsal de J3 incorrecto')

    room_obj = app.room_manager.instance_variable_get(:@rooms)[code]

    # Helper para completar 1 ronda de carrera
    complete_round = lambda do |round_num, clients_arr, reconnect_c1: false|
      clients_arr.each { |c| c.wait_for(9.0) { |m| m['type'] == 'race_go' } }
      sleep 0.16

      if reconnect_c1
        clients_arr[0].close
        sleep 0.1
        c1_new = CustomWsClient.new(port)
        clients << c1_new
        c1_new.wait_for { |m| m['type'] == 'welcome' }
        c1_new.send_json({ type: 'reconnect', roomCode: code, playerToken: tok1 })
        rec = c1_new.wait_for(5.0) { |m| m['type'] == 'reconnected' }
        assert(rec['customization'] && rec['customization']['number'] == 77, 'Reconexión no recuperó el dorsal #77')
        assert(rec['customization']['bodyColor'] == '#f97316', 'Reconexión no recuperó el color #f97316')
        assert(rec['customization']['livery'] == 'tech', 'Reconexión no recuperó la pegatina tech')
        clients_arr[0] = c1_new
        puts '  ✓ Reconexión en carrera conserva íntegramente la personalización'
      end

      # Simular finalización con tiempos válidos en servidor
      room_obj.instance_variable_get(:@mutex).synchronize do
        room_obj.players[0][:lap1_valid] = true; room_obj.players[0][:lap1_ms] = 18_100 + round_num * 100
        room_obj.players[0][:best_lap_ms] = 18_100 + round_num * 100; room_obj.players[0][:valid_laps_count] = 1
        room_obj.players[0][:lap_phase] = 'finished'

        room_obj.players[1][:lap1_valid] = true; room_obj.players[1][:lap1_ms] = 19_000 + round_num * 100
        room_obj.players[1][:best_lap_ms] = 19_000 + round_num * 100; room_obj.players[1][:valid_laps_count] = 1
        room_obj.players[1][:lap_phase] = 'finished'

        room_obj.players[2][:lap1_valid] = true; room_obj.players[2][:lap1_ms] = 20_200 + round_num * 100
        room_obj.players[2][:best_lap_ms] = 20_200 + round_num * 100; room_obj.players[2][:valid_laps_count] = 1
        room_obj.players[2][:lap_phase] = 'finished'
      end

      podium = clients_arr[0].wait_for(8.0) { |m| m['type'] == 'podium_final' }
      clients_arr[1..2].each { |c| c.wait_for(8.0) { |m| m['type'] == 'podium_final' } }
      podium
    end

    active_clients = [c1, c2, c3]

    # Ronda 1 (Montmeló) con reconexión de J1
    pod1 = complete_round.call(1, active_clients, reconnect_c1: true)
    assert(pod1['room']['canCustomize'] == false, 'La personalización debe estar bloqueada tras la ronda 1 del campeonato')
    active_clients[0].send_json({
      type: 'update_customization',
      customization: { bodyColor: '#109339', number: 10, livery: 'classic_crt', helmet: 'white', effect: 'none' }
    })
    locked_err = active_clients[0].wait_for { |m| m['type'] == 'customization_error' }
    assert(locked_err['code'] == 'customization_locked', "Esperado customization_locked, recibido: #{locked_err.inspect}")
    puts '  ✓ Bloqueo de personalización durante campeonato activo verificado'

    # Avanzar rondas 2, 3 y 4 del campeonato
    [2, 3, 4].each do |r|
      active_clients.each { |c| c.send_json({ type: 'request_next_championship_race' }) }
      active_clients.each { |c| c.wait_for(5.0) { |m| m['type'] == 'rematch_started' } }
      pod = complete_round.call(r, active_clients)
      if r < 4
        assert(pod['room']['canCustomize'] == false, "Debe seguir bloqueado tras ronda #{r}")
      else
        assert(pod['room']['championship']['finished'] == true, 'Campeonato debería haber finalizado en ronda 4')
        assert(pod['room']['canCustomize'] == true, 'Al terminar el campeonato debe desbloquearse la personalización')
      end
    end

    # Verificar que al terminar el campeonato se puede volver a personalizar antes de revancha o cambio de circuito
    active_clients[0].send_json({
      type: 'update_customization',
      customization: { bodyColor: '#ec4899', number: 55, livery: 'modern', helmet: 'racing', effect: 'soft_glow' }
    })
    u_after = active_clients[0].wait_for { |m| m['type'] == 'customization_updated' }
    assert(u_after['customization']['number'] == 55 && u_after['customization']['bodyColor'] == '#ec4899', 'No se pudo personalizar tras finalizar el campeonato')
    puts '  ✓ Desbloqueo de personalización al completar el campeonato verificado'

    # Cambio de circuito tras el campeonato: mantiene la nueva personalización (#55 rosa)
    active_clients.each { |c| c.send_json({ type: 'request_change_circuit', circuitId: 'monaco', mode: 'single' }) }
    rem = active_clients[0].wait_for(5.0) { |m| m['type'] == 'rematch_started' }
    j1_entry = rem['room']['standings'].find { |s| s['slotIndex'] == 0 }
    assert(j1_entry['carNumber'] == 55 && j1_entry['bodyColor'] == '#ec4899', 'Cambio de circuito no preservó la personalización')
    puts '  ✓ Preservación de personalización al cambiar de circuito verificada'

    # 4. Verificar almacenamiento SQLite y endpoints API con color hex y dorsal
    daily_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port}/api/daily-podium")))
    assert(daily_res['entries'].length == 3, 'Podio diario debe tener 3 entradas')
    assert(daily_res['entries'].any? { |e| e['carNumber'] == 77 && e['carColor'] == '#f97316' }, "Podio diario sin dorsal #77 ni color hex: #{daily_res['entries'].inspect}")

    lb_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port}/api/leaderboards")))
    assert(lb_res['globalHistoricalTop'].any? { |e| e['carNumber'] == 88 && e['carColor'] == '#06b6d4' }, 'Top histórico global sin dorsal #88')
    assert(lb_res['history'].any? { |e| e['carNumber'] == 333 && e['carColor'] == '#9333ea' }, 'Historial sin dorsal #333')

    stats_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port}/api/stats")))
    assert(stats_res['circuitRecords'].any? { |r| r['record'] && r['record']['carNumber'] }, 'Récords por circuito en estadísticas sin carNumber')
    puts '  ✓ Clasificaciones, podio diario, historial y estadísticas guardan y devuelven dorsal y color personalizado'
  ensure
    clients.each(&:close)
    app.stop
  end
end

puts 'Todas las pruebas de personalización superadas correctamente.'
