# frozen_string_literal: true

$LOAD_PATH.unshift(File.expand_path('../server', __dir__))
require 'base64'
require 'digest/sha1'
require 'json'
require 'securerandom'
require 'socket'
require 'timeout'
require 'app'

def assert(cond, msg)
  raise "INTEGRATION ASSERTION FAILED: #{msg}" unless cond
end

# Cliente WebSocket RFC 6455 ligero para pruebas de integración reales.
class TestWsClient
  attr_reader :messages

  def initialize(port)
    @socket = TCPSocket.new('127.0.0.1', port)
    @messages = []
    @mutex = Mutex.new
    @closed = false
    handshake(port)
    @reader = Thread.new { read_loop }
  end

  def send_json(obj)
    send_frame(0x1, JSON.generate(obj))
  end

  def wait_for(timeout_s = 4.0)
    deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + timeout_s
    loop do
      @mutex.synchronize do
        idx = @messages.index { |m| yield(m) }
        return @messages.delete_at(idx) if idx
      end
      raise 'Timeout esperando mensaje WebSocket' if Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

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

  def handshake(port)
    key = Base64.strict_encode64(SecureRandom.random_bytes(16))
    req = "GET /ws HTTP/1.1\r\n" \
          "Host: 127.0.0.1:#{port}\r\n" \
          "Upgrade: websocket\r\n" \
          "Connection: Upgrade\r\n" \
          "Sec-WebSocket-Key: #{key}\r\n" \
          "Sec-WebSocket-Version: 13\r\n\r\n"
    @socket.write(req)
    head = +''
    while (line = @socket.gets("\n"))
      head << line
      break if line == "\r\n" || line == "\n"
    end
    raise "Handshake fallido: #{head}" unless head.include?('101 Switching Protocols')
  end

  def send_frame(opcode, data)
    bytes = data.to_s.b
    len = bytes.bytesize
    mask = SecureRandom.random_bytes(4).bytes
    header = [0x80 | opcode]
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

  def read_exact(n)
    return ''.b if n.zero?

    buf = +''.b
    while buf.bytesize < n
      buf << @socket.readpartial(n - buf.bytesize)
    end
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
      if len == 126
        len = read_exact(2).unpack1('n')
      elsif len == 127
        len = read_exact(8).unpack1('Q>')
      end
      payload = read_exact(len)
      break unless payload

      if opcode == 0x1
        msg = JSON.parse(payload.force_encoding('UTF-8'))
        @mutex.synchronize { @messages << msg }
      elsif opcode == 0x8
        break
      elsif opcode == 0x9
        send_frame(0xA, payload)
      end
    end
  end
end

puts '=== Pruebas de integración multijugador (5 salas / 15 jugadores, reconexión, anti-trampas, revancha) ==='

# Configurar entorno de prueba rápido pero manteniendo validación real
ENV['PORT'] = '0'
ENV['HOST'] = '127.0.0.1'
ENV['MAX_ROOMS'] = '5'
ENV['ROOM_START_WAIT_SECONDS'] = '1'
ENV['FINISH_GRACE_SECONDS'] = '2'
ENV['ABANDONED_ROOM_TTL_SECONDS'] = '10'
ENV['RATE_LIMIT_CREATE_MAX'] = '30'
ENV['RATE_LIMIT_JOIN_MAX'] = '50'
ENV['RATE_LIMIT_NICKNAME_MAX'] = '50'

cfg = CRT::Config.new(root_dir: File.expand_path('..', __dir__), env_file: '/nonexistent')
storage = CRT::MemoryStorage.new
app = CRT::Application.new(config: cfg, storage: storage)
app.start(background: true)
port = app.server.port

clients = []
begin
  # 1. Crear 5 salas simultáneas con 3 jugadores cada una (15 jugadores concurrentes)
  room_codes = []
  room_players = {}

  5.times do |r_idx|
    c1 = TestWsClient.new(port)
    clients << c1
    c1.wait_for { |m| m['type'] == 'welcome' }
    c1.send_json({ type: 'create_room', nickname: "P#{r_idx}Verde" })
    j1 = c1.wait_for { |m| m['type'] == 'joined_room' }
    assert(j1['color'] == 'green' && j1['slotIndex'] == 0, 'Primer jugador debe ser verde')
    code = j1['roomCode']
    room_codes << code

    c2 = TestWsClient.new(port)
    clients << c2
    c2.wait_for { |m| m['type'] == 'welcome' }
    c2.send_json({ type: 'join_room', roomCode: code, nickname: "P#{r_idx}Azul" })
    j2 = c2.wait_for { |m| m['type'] == 'joined_room' }
    assert(j2['color'] == 'blue' && j2['slotIndex'] == 1, 'Segundo jugador debe ser azul')

    c3 = TestWsClient.new(port)
    clients << c3
    c3.wait_for { |m| m['type'] == 'welcome' }
    c3.send_json({ type: 'join_room', roomCode: code, nickname: "P#{r_idx}Rojo" })
    j3 = c3.wait_for { |m| m['type'] == 'joined_room' }
    assert(j3['color'] == 'red' && j3['slotIndex'] == 2, 'Tercer jugador debe ser rojo')

    room_players[code] = [
      { client: c1, token: j1['playerToken'] },
      { client: c2, token: j2['playerToken'] },
      { client: c3, token: j3['playerToken'] }
    ]
  end

  assert(app.room_manager.active_room_count == 5, 'Deben coexistir 5 salas')
  assert(app.room_manager.active_player_count == 15, 'Deben existir 15 jugadores activos')

  # 2. Rechazar 4.º jugador en una sala llena y rechazar 6.ª sala
  extra = TestWsClient.new(port)
  clients << extra
  extra.wait_for { |m| m['type'] == 'welcome' }
  extra.send_json({ type: 'join_room', roomCode: room_codes[0], nickname: 'Cuarto' })
  err_full = extra.wait_for { |m| m['type'] == 'error' }
  assert(err_full['code'] == 'join_failed', 'Debe rechazar 4.º jugador')

  extra.send_json({ type: 'create_room', nickname: 'SalaSexta' })
  err_rooms = extra.wait_for { |m| m['type'] == 'error' }
  assert(err_rooms['code'] == 'server_full', 'Debe rechazar 6.ª sala')

  extra.send_json({ type: 'join_room', roomCode: 'ZZZZ22', nickname: 'Inexistente' })
  err_missing = extra.wait_for { |m| m['type'] == 'error' }
  assert(err_missing['code'] == 'room_not_found', 'Debe rechazar código inexistente')

  # 3. Esperar inicio automático en las 5 salas (countdown -> race_go)
  room_codes.each do |code|
    room_players[code].each do |p|
      p[:client].wait_for(6.0) { |m| m['type'] == 'race_go' }
    end
  end
  puts '  ✓ 5 salas y 15 jugadores arrancaron automáticamente e independientes'

  # 4. Reconexión en sala 0 sin duplicar jugador
  code0 = room_codes[0]
  p2_old = room_players[code0][1][:client]
  p2_token = room_players[code0][1][:token]
  p2_old.close
  sleep 0.1

  p2_new = TestWsClient.new(port)
  clients << p2_new
  p2_new.wait_for { |m| m['type'] == 'welcome' }
  p2_new.send_json({ type: 'reconnect', roomCode: code0, playerToken: p2_token })
  rec = p2_new.wait_for { |m| m['type'] == 'reconnected' }
  assert(rec['color'] == 'blue' && rec['slotIndex'] == 1, 'Reconexión debe mantener color y plaza')
  assert(rec['room']['playerCount'] == 3, 'No debe duplicar jugadores tras reconectar')
  room_players[code0][1][:client] = p2_new
  puts '  ✓ Reconexión sin duplicación validada'

  # 5. Anti-trampas en servidor: intentar terminar vuelta sin checkpoints o más rápido que el mínimo físico
  p1 = room_players[code0][0][:client]
  tv = CRT::TrackValidator.new
  # Intentar terminar práctica inmediatamente
  p1.send_json({ type: 'finish_practice', x: tv.finish_line[:x], y: tv.finish_line[:y] })
  sleep 0.1
  # Enviar los 10 checkpoints pero demasiado rápido (< min_sector_ms) y finish_lap con lapMs falso
  tv.checkpoints.each do |cp|
    p1.send_json({ type: 'cp', checkpointIndex: cp[:index], x: cp[:x], y: cp[:y] })
  end
  p1.send_json({ type: 'finish_lap', lapNumber: 1, valid: true, lapMs: 1200, x: tv.finish_line[:x], y: tv.finish_line[:y] })
  sleep 0.1
  # Verificar que el podio sigue sin tiempos manipulados
  assert(storage.get_daily_podium(CRT::MadridClock.current_day_key).empty?, 'No debe aceptar tiempos manipulados')
  puts '  ✓ Bloqueo de manipulación de tiempos y saltos de control validado'

  # 6. Simular cierre a podio con jugadores completando y revancha / nueva sala
  # Forzar transición directa de sala 1 usando la lógica de Room#handle_finish_lap tras lap validada?
  # Probemos revancha/nueva sala en sala 1 verificando que independencia entre salas funciona:
  room1_obj = app.room_manager.instance_variable_get(:@rooms)[room_codes[1]]
  room1_obj.instance_variable_get(:@mutex).synchronize do
    room1_obj.instance_variable_set(:@state, 'podium')
    room1_obj.players.each { |pl| pl[:lap_phase] = 'finished' }
  end
  room_players[room_codes[1]].each do |pl|
    pl[:client].send_json({ type: 'request_rematch' })
  end
  room_players[room_codes[1]].each do |pl|
    rm = pl[:client].wait_for(3.0) { |m| m['type'] == 'rematch_started' }
    assert(rm['room']['standings'].length == 3, 'Revancha debe conservar los 3 jugadores')
  end
  puts '  ✓ Revancha conservando los 3 jugadores validada'

  # Nueva sala en sala 2
  room2_obj = app.room_manager.instance_variable_get(:@rooms)[room_codes[2]]
  room2_obj.instance_variable_get(:@mutex).synchronize do
    room2_obj.instance_variable_set(:@state, 'podium')
    room2_obj.players.each { |pl| pl[:lap_phase] = 'finished' }
  end
  room_players[room_codes[2]][0][:client].send_json({ type: 'request_new_room' })
  nr = room_players[room_codes[2]][0][:client].wait_for(3.0) { |m| m['type'] == 'new_room_created' }
  assert(nr['newCode'] && nr['newCode'] != room_codes[2], 'Nueva sala debe generar código nuevo')
  puts '  ✓ Nueva sala con código renovado y aislamiento validada'
ensure
  clients.each(&:close)
  app.stop
end

puts 'Todas las pruebas de integración pasaron correctamente.'
