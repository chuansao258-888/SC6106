from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth import router as auth_router
from app.config import get_settings
from app.errors import register_error_handlers
from app.health import router as health_router
from app.participants import router as participants_router

settings = get_settings()
app = FastAPI(title="InvoiceChain API", version="0.1.0")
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
app.include_router(health_router)
app.include_router(health_router, prefix="/api/v1")
