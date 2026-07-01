"""Redis caching for expensive API queries."""
import hashlib
import json
import os
from functools import wraps
from typing import Any, Callable, Optional

import redis

# Redis connection settings (configurable via environment)
REDIS_HOST = os.getenv("REDIS_HOST", "localhost")
REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))
REDIS_DB = int(os.getenv("REDIS_DB", "0"))
REDIS_PASSWORD = os.getenv("REDIS_PASSWORD", None)

# Default TTL for cached items (5 minutes)
DEFAULT_TTL = int(os.getenv("CACHE_TTL", "300"))

# Global Redis client (lazy initialized)
_redis_client: Optional[redis.Redis] = None


def get_redis() -> Optional[redis.Redis]:
    """Get Redis client, lazily initialized.

    Returns None if Redis is not available (graceful degradation).
    """
    global _redis_client

    if _redis_client is None:
        try:
            _redis_client = redis.Redis(
                host=REDIS_HOST,
                port=REDIS_PORT,
                db=REDIS_DB,
                password=REDIS_PASSWORD,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
            )
            # Test connection
            _redis_client.ping()
        except (redis.ConnectionError, redis.TimeoutError):
            _redis_client = None

    return _redis_client


def cache_key(*args: Any, prefix: str = "cache") -> str:
    """Generate a cache key from arguments.

    Args:
        *args: Values to include in the key
        prefix: Key prefix for namespacing

    Returns:
        A hash-based cache key string
    """
    # Serialize args to JSON for consistent hashing
    data = json.dumps(args, sort_keys=True, default=str)
    hash_val = hashlib.md5(data.encode()).hexdigest()[:16]
    return f"{prefix}:{hash_val}"


def cached(prefix: str = "api", ttl: int = DEFAULT_TTL):
    """Decorator to cache function results in Redis.

    Args:
        prefix: Cache key prefix
        ttl: Time-to-live in seconds

    Usage:
        @cached(prefix="clusters", ttl=60)
        def get_clusters(zoom, bounds, filters):
            # expensive computation
            return result
    """
    def decorator(func: Callable) -> Callable:
        @wraps(func)
        def wrapper(*args, **kwargs):
            client = get_redis()

            # If Redis unavailable, just call the function
            if client is None:
                return func(*args, **kwargs)

            # Generate cache key from function name and arguments
            key = cache_key(func.__name__, args, kwargs, prefix=prefix)

            try:
                # Try to get cached result
                cached_data = client.get(key)
                if cached_data is not None:
                    return json.loads(cached_data)
            except (redis.RedisError, json.JSONDecodeError):
                # On any error, fall through to compute
                pass

            # Compute result
            result = func(*args, **kwargs)

            try:
                # Cache the result
                client.setex(key, ttl, json.dumps(result, default=str))
            except redis.RedisError:
                # Caching failed, but we still have the result
                pass

            return result

        return wrapper
    return decorator


def invalidate_pattern(pattern: str) -> int:
    """Invalidate all cache keys matching a pattern.

    Args:
        pattern: Redis glob pattern (e.g., "clusters:*")

    Returns:
        Number of keys deleted
    """
    client = get_redis()
    if client is None:
        return 0

    try:
        keys = list(client.scan_iter(match=pattern))
        if keys:
            return client.delete(*keys)
        return 0
    except redis.RedisError:
        return 0


def get_cache_stats() -> dict:
    """Get cache statistics for monitoring.

    Returns:
        Dict with cache stats or empty dict if unavailable
    """
    client = get_redis()
    if client is None:
        return {"available": False}

    try:
        info = client.info("stats")
        return {
            "available": True,
            "hits": info.get("keyspace_hits", 0),
            "misses": info.get("keyspace_misses", 0),
            "keys": client.dbsize(),
        }
    except redis.RedisError:
        return {"available": False}
