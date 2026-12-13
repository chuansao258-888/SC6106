import asyncio
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth import router as auth_router
from app.config import get_settings
from app.errors import register_error_handlers
from app.health import router as health_router
from app.indexer import Indexer
from app.invoices import router as invoices_router
from app.listings import router as listings_router
from app.metrics import router as metrics_router
from app.participants import router as participants_router
from app.verification import router as verification_router

settings = get_settings()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = None
    # Tech Spec §3.2 / ADR-003: the indexer runs inside the API process, only with contracts configured.
    if settings.indexer_enabled and settings.contract_addresses:
        indexer = Indexer(settings=settings)
        task = asyncio.create_task(indexer.run_forever())
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(title="InvoiceChain API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

register_error_handlers(app)
app.include_router(auth_router, prefix="/api/v1")
app.include_router(participants_router, prefix="/api/v1")
app.include_router(verification_router, prefix="/api/v1")
app.include_router(invoices_router, prefix="/api/v1")
app.include_router(listings_router, prefix="/api/v1")
app.include_router(metrics_router, prefix="/api/v1")
app.include_router(health_router)
app.include_router(health_router, prefix="/api/v1")
