# frozen_string_literal: true

$LOAD_PATH.unshift(File.expand_path('../server', __dir__))
require 'config'
require 'security'
require 'storage'
require 'track_validator'

def assert(cond, msg)
  raise "ASSERTION FAILED: #{msg}" unless cond
end

puts '=== Pruebas unitarias de servidor, seguridad y almacenamiento ==='

# 1. Validación y saneamiento de apodos
assert(!CRT::Security.validate_nickname('')[:ok], 'Debe rechazar apodo vacío')
assert(!CRT::Security.validate_nickname('A')[:ok], 'Debe rechazar apodo < 2 chars')
assert(!CRT::Security.validate_nickname('A' * 17)[:ok], 'Debe rechazar apodo > 16 chars')
assert(!CRT::Security.validate_nickname('<script>alert(1)</script>')[:ok], 'Debe rechazar HTML/script')
assert(!CRT::Security.validate_nickname('javascript:alert(1)')[:ok], 'Debe rechazar javascript:')
assert(!CRT::Security.validate_nickname('gilipollas')[:ok], 'Debe rechazar insulto directo')
assert(!CRT::Security.validate_nickname('g1l1p0ll4s')[:ok], 'Debe rechazar leetspeak ofensivo')
assert(!CRT::Security.validate_nickname('c a b r ó n')[:ok], 'Debe rechazar insulto espaciado/acentuado')

ok_nick = CRT::Security.validate_nickname('  Lucía   CRT  ')
assert(ok_nick[:ok] && ok_nick[:value] == 'Lucía CRT', 'Debe limpiar espacios sobrantes')

%w[Carlos Lucía Pablo Elena Fernando Álvaro Sergio Marta Alba Hugo].each do |safe_name|
  res = CRT::Security.validate_nickname(safe_name)
  assert(res[:ok], "Nombre válido rechazado erróneamente: #{safe_name} -> #{res[:error]}")
end

escaped = CRT::Security.escape_html('<b onclick="x">\'&</b>')
assert(escaped == '&lt;b onclick=&quot;x&quot;&gt;&#39;&amp;&lt;/b&gt;', 'Escape HTML incorrecto')

# 2. Códigos de sala sin caracteres confusos
100.times do
  code = CRT::Security.generate_room_code
  assert(code.length == 6, 'Longitud de código debe ser 6')
  assert(!(code =~ /[0O1IL]/), "Código contiene carácter confuso: #{code}")
  assert(CRT::Security.validate_room_code(code)[:ok], 'Código generado debe validar')
end
assert(!CRT::Security.validate_room_code('ABC01L')[:ok], 'Debe rechazar código con caracteres confusos')

# 3. Rate limiter
limiter = CRT::RateLimiter.new(window_seconds: 5)
3.times { assert(limiter.allow?('ip:1.2.3.4', 3), 'Debe permitir dentro del cupo') }
assert(!limiter.allow?('ip:1.2.3.4', 3), 'Debe bloquear al superar límite')
assert(limiter.allow?('ip:5.6.7.8', 3), 'Otra IP debe mantener su propio cupo')

# 4. TrackValidator
tv = CRT::TrackValidator.new
assert((tv.total_length - 8629.051).abs < 0.1, 'Longitud de pista inesperada')
assert(tv.checkpoints.length == 10, 'Deben existir 10 puntos de control')
assert(tv.valid_finish_position?(1650, 420), 'Meta válida rechazada')
assert(!tv.valid_finish_position?(100, 100), 'Posición lejana a meta aceptada')
assert(!tv.physically_plausible_lap?(3000), 'Debe rechazar vuelta imposible de 3 s')
assert(tv.physically_plausible_lap?(21_450), 'Debe aceptar vuelta válida de 21.45 s')

# 5. Podio diario y desempates en MemoryStorage y SqliteStorage
test_db = "/tmp/crt_unit_test_#{Process.pid}.db"
File.delete(test_db) if File.exist?(test_db)

[CRT::MemoryStorage.new, CRT::SqliteStorage.new(test_db)].each do |storage|
  day = '2026-12-01'
  # Ana: mejor 20000, segunda 20500 (2 vueltas)
  storage.record_daily_entry(day_key: day, nickname: 'Ana', car_color: 'green', lap_ms: 20_000, second_lap_ms: 20_500, recorded_at_ms: 2000)
  # Luis: mejor 20000, solo 1 vuelta válida (pierde desempate contra Ana)
  storage.record_daily_entry(day_key: day, nickname: 'Luis', car_color: 'blue', lap_ms: 20_000, second_lap_ms: nil, recorded_at_ms: 1000)
  # Sara: mejor 20000, segunda 20300 (gana a Ana por mejor 2.ª vuelta)
  storage.record_daily_entry(day_key: day, nickname: 'Sara', car_color: 'red', lap_ms: 20_000, second_lap_ms: 20_300, recorded_at_ms: 3000)
  # Hugo: 19500 (1.º absoluto)
  storage.record_daily_entry(day_key: day, nickname: 'Hugo', car_color: 'green', lap_ms: 19_500, second_lap_ms: nil, recorded_at_ms: 4000)

  top3 = storage.get_daily_podium(day, 3)
  assert(top3.length == 3, 'Podio diario debe devolver top 3')
  assert(top3.map { |e| e[:nickname] } == %w[Hugo Sara Ana], "Orden incorrecto: #{top3.inspect}")

  # Reinicio al cambiar de día (00:00 Europe/Madrid)
  next_day = '2026-12-02'
  assert(storage.get_daily_podium(next_day, 3).empty?, 'Nuevo día debe empezar vacío')
end

File.delete(test_db) if File.exist?(test_db)
puts 'Todas las pruebas unitarias pasaron correctamente.'
