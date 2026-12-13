# frozen_string_literal: true

$LOAD_PATH.unshift(File.expand_path('../server', __dir__))
require 'base64'
require 'json'
require 'net/http'
require 'securerandom'
require 'socket'
require 'tmpdir'
require 'uri'
require 'app'

def assert(cond, msg)
  raise "HISTORY/CAPACITY ASSERTION FAILED: #{msg}" unless cond
end

class HistCapWsClient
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

puts '=== Pruebas de historial permanente, ranking histórico global y 30 salas simultáneas ==='

Dir.mktmpdir('crt_hist_cap_') do |tmpdir|
  db_path = File.join(tmpdir, 'permanent_history.db')

  # 1. Verificar capacidad por defecto de 30 salas simultáneas y funcionamiento de códigos
  ENV.delete('MAX_ROOMS')
  ENV.delete('MAX_WS_CLIENTS')
  ENV['PORT'] = '0'
  ENV['HOST'] = '127.0.0.1'
  ENV['ROOM_START_WAIT_SECONDS'] = '1'
  ENV['FINISH_GRACE_SECONDS'] = '2'
  ENV['RATE_LIMIT_CREATE_MAX'] = '100'
  ENV['RATE_LIMIT_JOIN_MAX'] = '200'
  ENV['RATE_LIMIT_NICKNAME_MAX'] = '200'

  cfg1 = CRT::Config.new(root_dir: File.expand_path('..', __dir__), env_file: '/nonexistent')
  assert(cfg1.max_rooms == 30, "El límite por defecto debe ser 30 salas, obtenido #{cfg1.max_rooms}")
  assert(cfg1.max_ws_clients >= 90, "MAX_WS_CLIENTS por defecto debe admitir al menos 90 jugadores, obtenido #{cfg1.max_ws_clients}")

  storage1 = CRT::SqliteStorage.new(db_path)
  app1 = CRT::Application.new(config: cfg1, storage: storage1)
  app1.start(background: true)
  port1 = app1.server.port

  clients = []
  begin
    codes = []
    30.times do |idx|
      c = HistCapWsClient.new(port1)
      clients << c
      c.wait_for { |m| m['type'] == 'welcome' }
      c.send_json({ type: 'create_room', nickname: "Sala#{idx + 1}Pil" })
      j = c.wait_for { |m| m['type'] == 'joined_room' }
      code = j['roomCode']
      assert(code.length == 6 && code =~ /\A[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}\z/, "Código inválido: #{code}")
      codes << code
    end

    assert(codes.uniq.length == 30, 'Los 30 códigos de sala deben ser únicos')
    assert(app1.room_manager.active_room_count == 30, "Deben coexistir 30 salas activas, obtenidas #{app1.room_manager.active_room_count}")

    health = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port1}/health")))
    assert(health['activeRooms'] == 30 && health['maxRooms'] == 30, "Health inesperado: #{health.inspect}")

    # La sala 31 debe rechazarse limpiamente
    c31 = HistCapWsClient.new(port1)
    clients << c31
    c31.wait_for { |m| m['type'] == 'welcome' }
    c31.send_json({ type: 'create_room', nickname: 'ExtraSala31' })
    err31 = c31.wait_for { |m| m['type'] == 'error' }
    assert(err31['code'] == 'server_full' && err31['message'].include?('30'), "Error esperado server_full(30), recibido: #{err31.inspect}")

    # Verificar unión por código a la sala 30 con otros 2 jugadores y arranque automático
    j30_b = HistCapWsClient.new(port1)
    j30_c = HistCapWsClient.new(port1)
    clients.push(j30_b, j30_c)
    j30_b.wait_for { |m| m['type'] == 'welcome' }
    j30_c.wait_for { |m| m['type'] == 'welcome' }
    j30_b.send_json({ type: 'join_room', roomCode: codes.last, nickname: 'Sala30Azul' })
    j30_b.wait_for { |m| m['type'] == 'joined_room' }
    j30_c.send_json({ type: 'join_room', roomCode: codes.last, nickname: 'Sala30Rojo' })
    j30_c.wait_for { |m| m['type'] == 'joined_room' }
    j30_c.wait_for(6.0) { |m| m['type'] == 'race_go' }
    puts '  ✓ Creación de 30 salas simultáneas, 30 códigos únicos, rechazo de la 31.ª y arranque automático verificados'

    # 2. Registrar 12 vueltas válidas repartidas en 2 fechas distintas, 4 circuitos y ambos modos
    samples = [
      { day: '2026-12-13', iso: '2026-12-13 10:15', nick: 'Piloto123',   cid: 'montmelo',    mode: 'single',       color: '#109339', num: 11, ms: 24_512 },
      { day: '2026-12-13', iso: '2026-12-13 10:18', nick: 'CRT_Racer',   cid: 'spa',         mode: 'championship', color: '#1d74f5', num: 22, ms: 26_103 },
      { day: '2026-12-13', iso: '2026-12-13 11:05', nick: 'VelocidadMax',cid: 'monaco',      mode: 'single',       color: '#e52e2e', num: 33, ms: 29_844 },
      { day: '2026-12-13', iso: '2026-12-13 12:30', nick: 'JoséUCO',     cid: 'montmelo',    mode: 'championship', color: '#f59e0b', num: 44, ms: 21_400 },
      { day: '2026-12-13', iso: '2026-12-13 13:10', nick: 'Piloto123',   cid: 'redbullring', mode: 'championship', color: '#109339', num: 11, ms: 19_950 },
      { day: '2026-12-14', iso: '2026-12-14 09:20', nick: 'IngenieroFS', cid: 'redbullring', mode: 'single',       color: '#9333ea', num: 55, ms: 18_203 },
      { day: '2026-12-14', iso: '2026-12-14 09:45', nick: 'RacingStud',  cid: 'montmelo',    mode: 'single',       color: '#06b6d4', num: 66, ms: 23_554 },
      { day: '2026-12-14', iso: '2026-12-14 10:02', nick: 'LauraFS',     cid: 'spa',         mode: 'championship', color: '#ec4899', num: 77, ms: 20_310 },
      { day: '2026-12-14', iso: '2026-12-14 10:30', nick: 'CarlosUCO',   cid: 'monaco',      mode: 'single',       color: '#f97316', num: 88, ms: 22_110 },
      { day: '2026-12-14', iso: '2026-12-14 11:00', nick: 'ElenaCRT',    cid: 'redbullring', mode: 'championship', color: '#14b8a6', num: 99, ms: 19_120 },
      { day: '2026-12-14', iso: '2026-12-14 11:15', nick: 'MateoCRT',    cid: 'spa',         mode: 'single',       color: '#6366f1', num: 12, ms: 25_000 },
      { day: '2026-12-14', iso: '2026-12-14 11:40', nick: 'SofíaCRT',    cid: 'montmelo',    mode: 'championship', color: '#84cc16', num: 14, ms: 20_890 }
    ]

    samples.each_with_index do |s, idx|
      storage1.record_daily_entry(
        day_key: s[:day],
        recorded_at_iso: s[:iso],
        circuit_id: s[:cid],
        mode: s[:mode],
        nickname: s[:nick],
        car_color: s[:color],
        car_number: s[:num],
        lap_ms: s[:ms],
        second_lap_ms: nil,
        recorded_at_ms: 1000 + idx * 50,
        room_code: "TST#{idx}"
      )
    end
  ensure
    clients.each(&:close)
    app1.stop
  end

  # 3. REINICIAR el servidor completamente con una nueva instancia apuntando a la misma BD SQLite
  cfg2 = CRT::Config.new(root_dir: File.expand_path('..', __dir__), env_file: '/nonexistent')
  storage2 = CRT::SqliteStorage.new(db_path)
  app2 = CRT::Application.new(config: cfg2, storage: storage2)
  app2.start(background: true)
  port2 = app2.server.port

  begin
    # Verificar persistencia tras reinicio
    all_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history")))
    assert(all_res['totalCount'] == 12, "Tras reinicio deben persistir 12 vueltas, obtenidas #{all_res['totalCount']}")
    assert(all_res['availableDates'] == %w[2026-12-14 2026-12-13], "Fechas disponibles incorrectas: #{all_res['availableDates'].inspect}")
    first_entry = all_res['entries'].first
    assert(first_entry['time'] == '11:40', "Hora incorrecta: #{first_entry['time']}")
    assert(first_entry['mode'] == 'championship' && first_entry['modeLabel'] == 'Campeonato', "Modo incorrecto: #{first_entry.inspect}")
    puts '  ✓ Persistencia permanente del historial tras reiniciar el servidor verificada'

    # 4. Filtro por fecha
    d13 = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history?date=2026-12-13")))
    assert(d13['totalCount'] == 5 && d13['entries'].all? { |e| e['dayKey'] == '2026-12-13' }, 'Filtro por fecha 2026-12-13 falló')

    d14 = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history?date=2026-12-14")))
    assert(d14['totalCount'] == 7 && d14['entries'].all? { |e| e['dayKey'] == '2026-12-14' }, 'Filtro por fecha 2026-12-14 falló')
    puts '  ✓ Consulta del historial por fecha verificada'

    # 5. Filtro por circuito
    spa_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history?circuit=spa")))
    assert(spa_res['totalCount'] == 3 && spa_res['entries'].all? { |e| e['circuitId'] == 'spa' }, 'Filtro por circuito spa falló')
    puts '  ✓ Consulta del historial por circuito verificada'

    # 6. Filtro por apodo (incluyendo mayúsculas/minúsculas y acentos)
    pil_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history?nickname=piloto123")))
    assert(pil_res['totalCount'] == 2 && pil_res['entries'].all? { |e| e['nickname'] == 'Piloto123' }, 'Filtro por apodo Piloto123 falló')

    jose_q = URI.encode_www_form_component('josé')
    jose_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history?nickname=#{jose_q}")))
    assert(jose_res['totalCount'] == 1 && jose_res['entries'].first['nickname'] == 'JoséUCO', "Filtro con acento José falló: #{jose_res.inspect}")

    # Filtro por tipo de partida (single / championship)
    champ_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history?mode=championship")))
    assert(champ_res['totalCount'] == 6 && champ_res['entries'].all? { |e| e['mode'] == 'championship' }, 'Filtro por modo championship falló')
    puts '  ✓ Consulta del historial por apodo (con acentos) y tipo de partida verificada'

    # 7. Ranking histórico global: Top 3, Top 10 y Ranking completo + actualización en vivo
    gh = all_res['globalHistorical']
    assert(gh['top3'].length == 3, 'Top 3 histórico debe tener 3 entradas')
    assert(gh['top10'].length == 10, 'Top 10 histórico debe tener 10 entradas')
    assert(gh['full'].length == 12, 'Ranking completo histórico debe tener 12 entradas')
    assert(gh['top3'][0]['nickname'] == 'IngenieroFS' && gh['top3'][0]['lapMs'] == 18_203, '1.º histórico esperado IngenieroFS')
    assert(gh['top3'][1]['nickname'] == 'ElenaCRT' && gh['top3'][1]['lapMs'] == 19_120, '2.º histórico esperado ElenaCRT')
    assert(gh['top3'][2]['nickname'] == 'Piloto123' && gh['top3'][2]['lapMs'] == 19_950, '3.º histórico esperado Piloto123')

    # Insertar nuevo récord histórico absoluto y comprobar actualización inmediata
    storage2.record_daily_entry(
      day_key: '2026-12-14',
      recorded_at_iso: '2026-12-14 12:00',
      circuit_id: 'redbullring',
      mode: 'single',
      nickname: 'RecordNuevo',
      car_color: '#109339',
      car_number: 1,
      lap_ms: 17_500,
      second_lap_ms: nil,
      recorded_at_ms: 9999,
      room_code: 'NEW1'
    )
    updated_res = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history")))
    assert(updated_res['globalHistorical']['top3'][0]['nickname'] == 'RecordNuevo', 'El ranking histórico debe actualizarse al instante')
    assert(updated_res['globalHistorical']['full'].length == 13, 'El ranking completo debe reflejar 13 registros')
    puts '  ✓ Ranking histórico global (Top 3, Top 10, completo) y actualización inmediata verificados'

    # 8. Convivencia entre Top Diario (se reinicia por día) e Historial Permanente (no se borra)
    daily_14 = storage2.get_daily_podium('2026-12-14', 3)
    assert(daily_14.length == 3 && daily_14.all? { |e| e[:dayKey] == '2026-12-14' }, 'Top diario de 2026-12-14 solo debe contener tiempos del día 14')
    assert(daily_14[0][:nickname] == 'RecordNuevo', 'Top diario del día 14 debe liderarlo RecordNuevo')

    # Simular cambio de día (2026-12-15): Top Diario queda vacío, pero Historial Permanente y Ranking Histórico siguen intactos
    daily_15 = storage2.get_daily_podium('2026-12-15', 3)
    assert(daily_15.empty?, 'Top diario del nuevo día 2026-12-15 debe reiniciarse a vacío')

    after_midnight = JSON.parse(Net::HTTP.get(URI("http://127.0.0.1:#{port2}/api/match-history")))
    assert(after_midnight['totalCount'] == 13, 'El historial permanente NO debe borrarse al cambiar de día')
    assert(after_midnight['globalHistorical']['top3'][0]['nickname'] == 'RecordNuevo', 'El ranking histórico NO debe reiniciarse al cambiar de día')
    puts '  ✓ Convivencia entre Top Diario (reinicio diario) e Historial Permanente (sin borrado) verificada'
  ensure
    app2.stop
  end
end

puts 'Todas las pruebas de historial permanente y capacidad de 30 salas superadas correctamente.'
