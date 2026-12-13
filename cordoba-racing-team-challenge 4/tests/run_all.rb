# frozen_string_literal: true

dir = __dir__
tests = %w[
  unit_server_test.rb
  frontend_engine_test.rb
  integration_multiplayer_test.rb
  expansion_multicircuit_test.rb
  customization_test.rb
  history_capacity_test.rb
  e2e_browser_test.rb
]

tests.each do |file|
  path = File.join(dir, file)
  puts "\n>>> Ejecutando #{file}..."
  ok = system('ruby', path)
  raise "Falló #{file}" unless ok
end

puts "\n=== SUITE COMPLETA SUPERADA CON ÉXITO ==="
