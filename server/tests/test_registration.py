from loom_server.redeem import code_hash, new_code
from loom_server.registration import allow_open_registration


def test_codes_are_unique_and_forgiving_to_type() -> None:
    codes = {new_code() for _ in range(1000)}
    assert len(codes) == 1000
    assert {len(code) for code in codes} == {19}
    assert code_hash("01AB-CDEF-GHJK-MNPQ") == code_hash(" olab cdef ghjk mnpq ")
    assert code_hash("01AB-CDEF-GHJK-MNPQ") != code_hash("01AB-CDEF-GHJK-MNPR")


def test_open_registration_is_limited_per_address() -> None:
    assert all(allow_open_registration("192.0.2.1", now) for now in range(20))
    assert not allow_open_registration("192.0.2.1", 30)
    assert allow_open_registration("192.0.2.2", 30)
    assert allow_open_registration("192.0.2.1", 3600)
