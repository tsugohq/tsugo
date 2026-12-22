# Without .go files, remove the lines about Go.
FROM golang:1.27 AS go

FROM oven/bun:1.4.5-slim AS bun

FROM node:24-slim AS build

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
# Go downloads its modules over HTTPS, and this image has no certificates.
COPY --from=go /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=go /usr/local/go /usr/local/go
ENV PATH=$PATH:/usr/local/go/bin

RUN npm install --global pnpm@12.8.1

WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile

ARG APP_URL
RUN pnpm build

FROM gcr.io/distroless/cc-debian12:nonroot

WORKDIR /app
COPY --from=build /app/out ./
COPY --from=build /app/db ./db

EXPOSE 3000
CMD ["./server"]
