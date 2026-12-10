# syntax=docker/dockerfile:1

# One Node version for build and runtime. Keep it equal to .nvmrc and package.json "engines".
# For reproducible production builds, pin the digest too: node:24-alpine@sha256:...
ARG NODE_IMAGE=node:24-alpine

# 1. Bundle the API, the migrator and all their dependencies into two files, so the runtime
#    image needs no node_modules and no npm. Not minified, so production stack traces stay readable.
FROM ${NODE_IMAGE} AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY src ./src
RUN npm run build

# 2. Collect a minimal root filesystem: the Node binary from the same image that built the bundle,
#    and exactly the shared libraries it links against (found with ldd). The official binary has
#    ICU and root CA certificates built in, so Intl, time zones and HTTPS work without extra files.
FROM ${NODE_IMAGE} AS rootfs
RUN mkdir -p /rootfs/usr/local/bin /rootfs/tmp \
 && cp /usr/local/bin/node /rootfs/usr/local/bin/node \
 && for lib in $(ldd /usr/local/bin/node | awk '/=>/ { print $3 }') /lib/ld-musl-*.so.1; do \
      mkdir -p "/rootfs$(dirname "$lib")" && cp -L "$lib" "/rootfs$lib"; \
    done \
 && chmod 1777 /rootfs/tmp \
 && chroot /rootfs /usr/local/bin/node -e "process.exit(0)"
# The chroot line fails the build if a shared library is missing from the copied filesystem.

# 3. Runtime from scratch: no shell, no package manager, nothing an attacker could use.
FROM scratch
COPY --from=rootfs /rootfs /
WORKDIR /app
COPY --from=build /build/dist/server.cjs /build/dist/migrate.cjs ./
COPY drizzle ./drizzle
ENV NODE_ENV=production PATH=/usr/local/bin
# 65534 = "nobody". There is no /etc/passwd in a scratch image, so the numeric id is used.
USER 65534:65534
EXPOSE 3000
# Docker and Compose use this; Kubernetes ignores it and needs its own httpGet probe on /health.
# No curl in the image, so Node itself does the request.
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# Same image runs migrations as a one-off job: `docker run ... <image> node migrate.cjs`
CMD ["node", "server.cjs"]
