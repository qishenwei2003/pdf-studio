"""
PKCS#7 Detached Digital Signature Helper for PDF Studio.
Uses cryptography (OpenSSL) to compute a PKCS#7 signature over PDF ByteRange.
"""

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.serialization import pkcs7


def sign_bytes_pkcs7(data: bytes, cert_pem: bytes, key_pem: bytes, password: bytes | None = None) -> bytes:
    cert = x509.load_pem_x509_certificate(cert_pem)
    key = serialization.load_pem_private_key(key_pem, password=password)
    builder = (
        pkcs7.PKCS7SignatureBuilder()
        .set_data(data)
        .add_signer(cert, key, hashes.SHA256())
    )
    return builder.sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.DetachedSignature])
