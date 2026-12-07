FROM ruby:3.3-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    sqlite3 \
    tzdata \
  && rm -rf /var/lib/apt/lists/*

ENV TZ=Europe/Madrid
ENV PORT=3000
ENV HOST=0.0.0.0
ENV STORAGE_BACKEND=sqlite
ENV DB_PATH=/app/data/crt_challenge.db

WORKDIR /app
COPY server ./server
COPY public ./public
COPY .env.example ./.env.example
RUN mkdir -p /app/data

EXPOSE 3000
CMD ["ruby", "server/app.rb"]
