# frozen_string_literal: true

require 'base64'
require 'digest/sha1'
require 'json'
require 'socket'

module CRT
  # Conexión WebSocket RFC 6455 individual, segura para escritura concurrente desde hilos.
  class WsClient
    attr_reader :id, :remote_ip, :connected_at
    attr_accessor :last_seen_at

    def initialize(id:, socket:, remote_ip:)
      @id = id
      @socket = socket
      @remote_ip = remote_ip
      @connected_at = monotonic_now
      @last_seen_at = @connected_at
      @write_mutex = Mutex.new
      @closed = false
    end

    def closed?
      @closed
    end

    def send_json(payload)
      send_frame(0x1, JSON.generate(payload))
    end

    def send_ping(data = '')
      send_frame(0x9, data)
    end

    def send_pong(data = '')
      send_frame(0xA, data)
    end

    def close(code = 1000, reason = '')
      return if @closed

      payload = [code].pack('n') + reason.to_s.b[0, 120]
      send_frame(0x8, payload)
    rescue StandardError
      # Ignorar errores al cerrar socket ya caído
    ensure
      force_close
    end

    def force_close
      @write_mutex.synchronize do
        return if @closed

        @closed = true
        begin
          @socket.close unless @socket.closed?
        rescue StandardError
          nil
        end
      end
    end

    private

    def monotonic_now
      Process.clock_gettime(Process::CLOCK_MONOTONIC)
    end

    def send_frame(opcode, data)
      bytes = data.to_s.b
      len = bytes.bytesize
      header = [0x80 | (opcode & 0x0F)]
      if len < 126
        header << len
      elsif len <= 65_535
        header << 126
        header.concat([len].pack('n').bytes)
      else
        header << 127
        header.concat([len].pack('Q>').bytes)
      end
      frame = header.pack('C*') + bytes

      @write_mutex.synchronize do
        return false if @closed

        @socket.write(frame)
        @socket.flush
        true
      end
    rescue StandardError
      force_close
      false
    end
  end

  # Servidor HTTP/1.1 + WebSocket (RFC 6455) sin dependencias externas.
  class HttpWsServer
    WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
    MAX_HTTP_HEADER_BYTES = 16_384
    MAX_WS_FRAME_BYTES = 65_536

    MIME_TYPES = {
      '.html' => 'text/html; charset=utf-8',
      '.css' => 'text/css; charset=utf-8',
      '.js' => 'application/javascript; charset=utf-8',
      '.mjs' => 'application/javascript; charset=utf-8',
      '.json' => 'application/json; charset=utf-8',
      '.webmanifest' => 'application/manifest+json; charset=utf-8',
      '.png' => 'image/png',
      '.jpg' => 'image/jpeg',
      '.jpeg' => 'image/jpeg',
      '.svg' => 'image/svg+xml; charset=utf-8',
      '.ico' => 'image/x-icon',
      '.txt' => 'text/plain; charset=utf-8'
    }.freeze

    def initialize(host:, port:, public_dir:, max_ws_clients: 30, allowed_origin: '*', trust_proxy: false)
      @host = host
      @port = port
      @public_dir = File.expand_path(public_dir)
      @max_ws_clients = max_ws_clients
      @allowed_origin = allowed_origin
      @trust_proxy = trust_proxy
      @clients = {}
      @clients_mutex = Mutex.new
      @next_client_id = 1
      @running = false
      @server = nil
      @http_routes = {}
      @ws_handlers = {
        open: proc {},
        message: proc {},
        close: proc {}
      }
    end

    attr_reader :port

    def on_http(method, path, &block)
      @http_routes["#{method.upcase} #{path}"] = block
    end

    def on_ws_open(&block)
      @ws_handlers[:open] = block
    end

    def on_ws_message(&block)
      @ws_handlers[:message] = block
    end

    def on_ws_close(&block)
      @ws_handlers[:close] = block
    end

    def ws_client_count
      @clients_mutex.synchronize { @clients.size }
    end

    def start(background: false)
      @server = TCPServer.new(@host, @port)
      @server.setsockopt(Socket::SOL_SOCKET, Socket::SO_REUSEADDR, 1)
      @port = @server.addr[1]
      @running = true

      @accept_thread = Thread.new { accept_loop }
      @accept_thread.join unless background
      self
    end

    def stop
      @running = false
      begin
        @server&.close
      rescue StandardError
        nil
      end
      clients_snapshot = @clients_mutex.synchronize { @clients.values.dup }
      clients_snapshot.each { |c| c.close(1001, 'Servidor detenido') }
      @clients_mutex.synchronize { @clients.clear }
      @accept_thread&.join(2)
    end

    private

    def accept_loop
      while @running
        begin
          socket = @server.accept
          Thread.new(socket) { |sock| handle_connection(sock) }
        rescue IOError, Errno::EBADF
          break unless @running
        rescue StandardError
          sleep 0.02
        end
      end
    end

    def handle_connection(socket)
      socket.setsockopt(Socket::IPPROTO_TCP, Socket::TCP_NODELAY, 1)
      remote_ip = extract_ip(socket)

      req = read_http_request(socket)
      unless req
        socket.close unless socket.closed?
        return
      end

      if @trust_proxy
        fwd = req[:headers]['x-forwarded-for'].to_s.split(',').first&.strip
        remote_ip = fwd if fwd && !fwd.empty?
      end

      if websocket_upgrade?(req[:headers])
        handle_websocket(socket, req, remote_ip)
      else
        handle_http(socket, req, remote_ip)
        socket.close unless socket.closed?
      end
    rescue StandardError
      begin
        socket.close unless socket.closed?
      rescue StandardError
        nil
      end
    end

    def extract_ip(socket)
      addr = socket.peeraddr(false)
      addr && addr[3] ? addr[3].to_s : 'unknown'
    rescue StandardError
      'unknown'
    end

    def read_http_request(socket)
      raw_head = +''
      while !raw_head.include?("\r\n\r\n")
        chunk = socket.readpartial(2048)
        raw_head << chunk
        return nil if raw_head.bytesize > MAX_HTTP_HEADER_BYTES
      end

      head_part, remainder = raw_head.split("\r\n\r\n", 2)
      lines = head_part.split("\r\n")
      return nil if lines.empty?

      request_line = lines.shift
      parts = request_line.split(' ')
      return nil unless parts.length >= 2

      method = parts[0].upcase
      raw_target = parts[1]
      path, query = raw_target.split('?', 2)

      headers = {}
      lines.each do |line|
        k, v = line.split(':', 2)
        next unless k && v

        headers[k.strip.downcase] = v.strip
      end

      content_length = headers['content-length'].to_i
      body = remainder.to_s.b
      if content_length.positive?
        return nil if content_length > 65_536

        while body.bytesize < content_length
          body << socket.readpartial(content_length - body.bytesize)
        end
        body = body.byteslice(0, content_length)
      end

      {
        method: method,
        path: path || '/',
        query: query.to_s,
        headers: headers,
        body: body
      }
    rescue EOFError, IOError, Errno::ECONNRESET
      nil
    end

    def websocket_upgrade?(headers)
      upgrade = headers['upgrade'].to_s.downcase
      connection = headers['connection'].to_s.downcase
      upgrade == 'websocket' && connection.include?('upgrade') && headers.key?('sec-websocket-key')
    end

    def handle_http(socket, req, remote_ip)
      route_key = "#{req[:method]} #{req[:path]}"
      if (handler = @http_routes[route_key])
        res = handler.call(req, remote_ip)
        status = res[:status] || 200
        ctype = res[:content_type] || 'application/json; charset=utf-8'
        body = res[:body].to_s
        extra_headers = res[:headers] || {}
        write_http_response(socket, status, ctype, body, extra_headers)
        return
      end

      unless %w[GET HEAD].include?(req[:method])
        write_json_error(socket, 405, 'Método no permitido.')
        return
      end

      serve_static(socket, req[:path], head_only: req[:method] == 'HEAD')
    end

    def serve_static(socket, req_path, head_only: false)
      clean_path = req_path == '/' ? '/index.html' : req_path
      # Decodificar %20 básico y bloquear secuencias sospechosas
      clean_path = clean_path.gsub('%20', ' ')
      if clean_path.include?("\0") || clean_path.include?('..')
        write_json_error(socket, 403, 'Acceso denegado.')
        return
      end

      rel = clean_path.sub(%r{\A/+}, '')
      target = File.expand_path(rel, @public_dir)
      unless target == @public_dir || target.start_with?(@public_dir + File::SEPARATOR)
        write_json_error(socket, 403, 'Acceso denegado.')
        return
      end

      unless File.file?(target)
        write_json_error(socket, 404, 'Recurso no encontrado.')
        return
      end

      ext = File.extname(target).downcase
      ctype = MIME_TYPES[ext] || 'application/octet-stream'
      data = head_only ? '' : File.binread(target)
      cache_ctrl = %w[.html .js .css].include?(ext) ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600'
      write_http_response(
        socket,
        200,
        ctype,
        data,
        { 'Cache-Control' => cache_ctrl },
        content_length_override: File.size(target)
      )
    end

    def write_json_error(socket, status, message)
      write_http_response(
        socket,
        status,
        'application/json; charset=utf-8',
        JSON.generate({ error: message })
      )
    end

    def write_http_response(socket, status, content_type, body, extra_headers = {}, content_length_override: nil)
      reason = {
        200 => 'OK',
        400 => 'Bad Request',
        403 => 'Forbidden',
        404 => 'Not Found',
        405 => 'Method Not Allowed',
        429 => 'Too Many Requests',
        500 => 'Internal Server Error'
      }[status] || 'OK'

      bytes = body.to_s.b
      len = content_length_override || bytes.bytesize

      headers = {
        'Content-Type' => content_type,
        'Content-Length' => len.to_s,
        'Connection' => 'close',
        'X-Content-Type-Options' => 'nosniff',
        'X-Frame-Options' => 'DENY',
        'Referrer-Policy' => 'no-referrer',
        'Content-Security-Policy' => "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src * ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
      }
      headers['Access-Control-Allow-Origin'] = @allowed_origin if @allowed_origin && !@allowed_origin.empty?
      headers.merge!(extra_headers)

      resp = +"HTTP/1.1 #{status} #{reason}\r\n"
      headers.each { |k, v| resp << "#{k}: #{v}\r\n" }
      resp << "\r\n"
      socket.write(resp)
      socket.write(bytes) unless bytes.empty?
      socket.flush
    end

    def handle_websocket(socket, req, remote_ip)
      unless req[:path] == '/ws'
        write_json_error(socket, 404, 'Ruta WebSocket no encontrada.')
        socket.close
        return
      end

      if ws_client_count >= @max_ws_clients
        write_json_error(socket, 429, 'Servidor completo temporalmente. Inténtalo en unos segundos.')
        socket.close
        return
      end

      ws_key = req[:headers]['sec-websocket-key'].to_s.strip
      accept = Base64.strict_encode64(Digest::SHA1.digest(ws_key + WS_GUID))

      handshake = +"HTTP/1.1 101 Switching Protocols\r\n"
      handshake << "Upgrade: websocket\r\n"
      handshake << "Connection: Upgrade\r\n"
      handshake << "Sec-WebSocket-Accept: #{accept}\r\n"
      handshake << "\r\n"
      socket.write(handshake)
      socket.flush

      client = @clients_mutex.synchronize do
        cid = "c#{@next_client_id}"
        @next_client_id += 1
        c = WsClient.new(id: cid, socket: socket, remote_ip: remote_ip)
        @clients[cid] = c
        c
      end

      @ws_handlers[:open].call(client)
      read_ws_loop(client, socket)
    ensure
      if client
        @clients_mutex.synchronize { @clients.delete(client.id) }
        client.force_close
        @ws_handlers[:close].call(client)
      end
    end

    def read_ws_loop(client, socket)
      fragmented_buf = +''
      fragmented_opcode = nil

      loop do
        frame = read_ws_frame(socket)
        break unless frame

        client.last_seen_at = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        opcode = frame[:opcode]
        fin = frame[:fin]
        payload = frame[:payload]

        case opcode
        when 0x8 # Close
          client.close(1000, 'Cierre solicitado')
          break
        when 0x9 # Ping
          client.send_pong(payload)
        when 0xA # Pong
          next
        when 0x1, 0x2, 0x0
          if opcode != 0x0
            fragmented_opcode = opcode
            fragmented_buf = payload.dup
          else
            fragmented_buf << payload
          end

          break if fragmented_buf.bytesize > MAX_WS_FRAME_BYTES

          if fin
            if fragmented_opcode == 0x1
              text = fragmented_buf.force_encoding('UTF-8')
              if text.valid_encoding?
                @ws_handlers[:message].call(client, text)
              else
                client.close(1007, 'Codificación UTF-8 inválida')
                break
              end
            end
            fragmented_buf = +''
            fragmented_opcode = nil
          end
        else
          client.close(1003, 'Opcode no soportado')
          break
        end
      end
    end

    def read_ws_frame(socket)
      b1_b2 = read_exact(socket, 2)
      return nil unless b1_b2

      b1, b2 = b1_b2.unpack('CC')
      fin = (b1 & 0x80) != 0
      opcode = b1 & 0x0F
      masked = (b2 & 0x80) != 0
      len = b2 & 0x7F

      # RFC 6455 exige que todos los frames de cliente estén enmascarados
      return nil unless masked

      if len == 126
        ext = read_exact(socket, 2)
        return nil unless ext

        len = ext.unpack1('n')
      elsif len == 127
        ext = read_exact(socket, 8)
        return nil unless ext

        len = ext.unpack1('Q>')
      end

      return nil if len > MAX_WS_FRAME_BYTES

      mask_key = read_exact(socket, 4)
      return nil unless mask_key

      mask_bytes = mask_key.bytes
      payload = len.zero? ? ''.b : read_exact(socket, len)
      return nil unless payload

      unmasked = String.new(capacity: len)
      payload.bytes.each_with_index do |byte, i|
        unmasked << (byte ^ mask_bytes[i & 3]).chr
      end

      { fin: fin, opcode: opcode, payload: unmasked }
    end

    def read_exact(socket, n)
      return ''.b if n.zero?

      buf = +''.b
      while buf.bytesize < n
        chunk = socket.readpartial(n - buf.bytesize)
        buf << chunk
      end
      buf
    rescue EOFError, IOError, Errno::ECONNRESET
      nil
    end
  end
end
