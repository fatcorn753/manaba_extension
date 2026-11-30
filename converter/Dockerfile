FROM denoland/deno:bin-2.2.8 AS deno-bin

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    libreoffice-impress \
    libreoffice-l10n-ja \
    fonts-noto-cjk \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=deno-bin /deno /usr/local/bin/deno

WORKDIR /app
COPY local_server.ts /app/local_server.ts

ENV HOST=0.0.0.0
ENV PORT=8787
ENV CONVERTER_ENGINE=soffice

EXPOSE 8787

CMD ["deno", "run", "--allow-net", "--allow-run", "--allow-read", "--allow-write", "--allow-env", "/app/local_server.ts"]
