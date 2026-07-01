# Build stage
FROM node:20-alpine AS build
WORKDIR /app

# Configure Artifact Keeper for npm
ARG NPM_TOKEN
RUN echo "registry=https://artifacts.domain.com/" > .npmrc && \
    echo "//artifacts.domain.com/:_authToken=${NPM_TOKEN}" >> .npmrc

# Install dependencies
COPY package.json package-lock.json ./
RUN npm ci

# Copy source and build
COPY . .

# Build with API base set to empty string (relative URLs, routed by ingress)
ARG VITE_API_BASE=
ENV VITE_API_BASE=$VITE_API_BASE
RUN npm run build

# Production stage
FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
