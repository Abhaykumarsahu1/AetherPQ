// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Interface of the Fireblocks MLDSA44Verifier (MIT, unaudited).
/// pkBlob = contract whose runtime code is the precomputed expanded ML-DSA-44 key.
/// Signatures must be made with an EMPTY FIPS 204 context.
interface IMLDSAVerifier {
    function verify(address pkBlob, bytes calldata message, bytes calldata signature)
        external view returns (bool accepted);
}