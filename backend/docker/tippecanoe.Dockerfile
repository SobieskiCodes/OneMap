FROM alpine:3.19

RUN apk add --no-cache \
    git \
    bash \
    build-base \
    sqlite-dev \
    zlib-dev

RUN git clone https://github.com/felt/tippecanoe.git /tippecanoe \
    && cd /tippecanoe \
    && make -j \
    && make install \
    && rm -rf /tippecanoe

WORKDIR /data

ENTRYPOINT ["tippecanoe"]
