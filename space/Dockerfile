FROM ubuntu:24.04

ENV DEBIAN_FRONTEND=noninteractive

# libgomp1 is the OpenMP runtime llama.cpp links against; libcurl4t64 is the soname
# it expects on Ubuntu 24.04 (the package was renamed for the time_t transition).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      libgomp1 \
      libcurl4t64 \
    && rm -rf /var/lib/apt/lists/*

# Pin the exact llama.cpp release the adapter was validated against, so the qwen35
# hybrid SSM/attention tensors and the --lora loader behave identically to the local run.
ARG LLAMA_RELEASE=b13171
RUN curl -fsSL -o /tmp/llama.tar.gz \
      "https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_RELEASE}/llama-${LLAMA_RELEASE}-bin-ubuntu-x64.tar.gz" \
    && tar -xzf /tmp/llama.tar.gz -C /opt \
    && rm /tmp/llama.tar.gz \
    && test -x "/opt/llama-${LLAMA_RELEASE}/llama-server"

ENV LLAMA_BIN=/opt/llama-b13171
ENV LD_LIBRARY_PATH=/opt/llama-b13171

COPY start.sh /opt/start.sh
RUN chmod +x /opt/start.sh

# Spaces route traffic to app_port from README.md; this is a non-root port by default.
EXPOSE 7860

CMD ["/opt/start.sh"]
