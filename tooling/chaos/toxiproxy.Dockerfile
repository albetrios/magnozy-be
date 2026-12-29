# Local chaos Toxiproxy image.
#
# Built from the official Shopify Toxiproxy release binary instead of pulling
# ghcr.io/shopify/toxiproxy directly, because that image's blob CDN
# (pkg-containers.githubusercontent.com) is unreachable from some restricted
# dev/CI networks (HTTP 403), while github.com release assets are reachable.
# CI provisions Toxiproxy via a GitHub Actions service container, so this image
# is only used by the local `chaos` compose profile (`pnpm chaos:up`).
#
# The version is pinned to match the ghcr tag used by the CI chaos workflow.
FROM alpine:3.20
ARG TOXIPROXY_VERSION=2.12.0
# TARGETARCH is provided automatically by BuildKit (e.g. amd64, arm64) and matches the
# Toxiproxy release asset suffix, so the image builds natively on both Intel and ARM hosts.
ARG TARGETARCH
ADD --chmod=755 \
  https://github.com/Shopify/toxiproxy/releases/download/v${TOXIPROXY_VERSION}/toxiproxy-server-linux-${TARGETARCH} \
  /usr/local/bin/toxiproxy-server
# The release's own checksums (checksums.txt), so a replaced asset fails the build. ADD stays
# because COPY cannot download, and one `ADD --checksum` cannot name a hash per architecture.
# Bump them with TOXIPROXY_VERSION.
RUN case "${TARGETARCH}" in \
    amd64) checksum=556d891134a3c582dc1e1a3f7335fd55142e5965769855a00b944e13e48302fc ;; \
    arm64) checksum=53e770c1c3035b5a9f1bc629fce537db1f95f62b26f4ebe6e756afd701cf077c ;; \
    *) echo "No Toxiproxy checksum for ${TARGETARCH}" >&2; exit 1 ;; \
  esac \
  && echo "${checksum}  /usr/local/bin/toxiproxy-server" | sha256sum -c -
# Run as a non-root user (Trivy AVD-DS-0002). The proxy binds only high ports (8474 admin API,
# plus the dynamically-created listener ports >1024), so root is unnecessary.
RUN addgroup -S toxiproxy && adduser -S -G toxiproxy toxiproxy
USER toxiproxy
EXPOSE 8474
# Readiness probe via the admin API (also retires Trivy AVD-DS-0026); busybox wget ships in alpine.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8474/version || exit 1
# Bind the REST API to all interfaces so the published 8474 port is reachable from the host.
ENTRYPOINT ["/usr/local/bin/toxiproxy-server", "-host", "0.0.0.0"]
