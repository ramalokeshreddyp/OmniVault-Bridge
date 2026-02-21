FROM node:18-alpine

# Install curl for healthchecks
RUN apk add --no-cache curl python3 make g++

WORKDIR /usr/src/app

# Copy relayer package files
COPY relayer/package*.json ./

# Install dependencies
RUN npm install --production

# Copy relayer source
COPY relayer/ ./

# Create data directory
RUN mkdir -p /usr/src/app/data

CMD ["node", "index.js"]
