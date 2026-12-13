# frozen_string_literal: true

$LOAD_PATH.unshift(File.expand_path('../server', __dir__))
require 'net/http'
require 'open3'
require 'app'

def assert(cond, msg)
  raise "E2E ASSERTION FAILED: #{msg}" unless cond
end

puts '=== Pruebas E2E de servidor web, recursos y navegador Chrome ==='

ENV['PORT'] = '0'
ENV['HOST'] = '127.0.0.1'
cfg = CRT::Config.new(root_dir: File.expand_path('..', __dir__), env_file: '/nonexistent')
app = CRT::Application.new(config: cfg, storage: CRT::MemoryStorage.new)
app.start(background: true)
port = app.server.port

begin
  # 1. Verificar cabeceras de seguridad y todos los recursos estáticos
  paths = %w[
    /
    /css/styles.css
    /manifest.webmanifest
    /sw.js
    /assets/images/logo-crt.png
    /assets/sprites/car-green.svg
    /assets/sprites/car-blue.svg
    /assets/sprites/car-red.svg
    /js/ui/validation.js
    /js/audio/sound-engine.js
    /js/engine/track.js
    /js/engine/physics.js
    /js/engine/ghost.js
    /js/engine/race-session.js
    /js/engine/car-sprites.js
    /js/engine/renderer.js
    /js/net/ws-client.js
    /js/ui/controls.js
    /js/ui/hud.js
    /js/ui/garage.js
    /js/ui/local-mode.js
    /js/main.js
    /health
    /api/daily-podium
    /api/circuits
    /api/leaderboards
    /api/stats
    /api/match-history
  ]

  paths.each do |path|
    res = Net::HTTP.get_response(URI("http://127.0.0.1:#{port}#{path}"))
    assert(res.code == '200', "Recurso #{path} devolvió #{res.code}")
    assert(res['X-Content-Type-Options'] == 'nosniff', "Falta X-Content-Type-Options en #{path}")
    assert(res['X-Frame-Options'] == 'DENY', "Falta X-Frame-Options en #{path}")
  end

  # Bloqueo de traversal
  res_trav = Net::HTTP.get_response(URI("http://127.0.0.1:#{port}/../server/app.rb"))
  assert(%w[403 404].include?(res_trav.code), "Traversal debe bloquearse, devolvió #{res_trav.code}")
  puts "  ✓ #{paths.length} recursos HTTP y cabeceras de seguridad verificados"

  # 2. Verificar renderizado real en Google Chrome Headless
  chrome_bin = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if File.exist?(chrome_bin)
    stdout, stderr, status = Open3.capture3(
      chrome_bin,
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      '--virtual-time-budget=2500',
      '--dump-dom',
      "http://127.0.0.1:#{port}/"
    )
    assert(status.success?, "Chrome headless falló: #{stderr}")
    stdout = stdout.force_encoding('UTF-8')
    assert(stdout.include?('Córdoba Racing Team Challenge'), 'Falta título en DOM')
    assert(stdout.include?('Domina el circuito. Marca el mejor tiempo.'), 'Falta subtítulo en DOM')
    assert(stdout.include?('Crear sala'), 'Falta botón Crear sala')
    assert(stdout.include?('Unirse a una sala'), 'Falta botón Unirse a una sala')
    assert(stdout.include?('Personalizar coche'), 'Falta botón Personalizar coche')
    assert(stdout.include?('modal-garage'), 'Falta modal del garaje 2D')
    assert(stdout.include?('Historial de partidas'), 'Falta sección Historial de partidas')
    assert(stdout.include?('Clasificación histórica global'), 'Falta clasificación histórica global')
    assert(stdout.include?('assets/images/logo-crt.png'), 'Falta logotipo CRT')
    puts '  ✓ Google Chrome Headless renderizó la aplicación web correctamente'
  else
    puts '  ! Chrome no encontrado en ruta estándar; omitiendo comprobación visual headless'
  end
ensure
  app.stop
end

puts 'Pruebas E2E completadas correctamente.'
