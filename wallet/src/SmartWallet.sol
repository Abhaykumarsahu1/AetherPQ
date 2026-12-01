// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IMLDSAVerifier} from "./IMLDSAVerifier.sol";

contract SmartWallet {
    using ECDSA for bytes32;

    uint256 public constant BLOB_SIZE = 20_545; // 0x00 prefix + 20,544 payload

    address public immutable ecdsaSigner;
    IMLDSAVerifier public immutable mldsaVerifier;

    address public pkBlob;
    bytes32 public pkBlobCodehash;
    uint256 public nonce;

    event TransactionExecuted(address indexed to, uint256 value, bytes data);
    event KeyRotated(address indexed oldBlob, address indexed newBlob, bytes32 newCodehash, uint256 timestamp);

    error InvalidECDSASignature();
    error InvalidMLDSASignature();
    error BadBlob();
    error BlobIntegrity();
    error CallFailed();

    constructor(address _ecdsaSigner, address _mldsaVerifier, address _pkBlob) {
        ecdsaSigner = _ecdsaSigner;
        mldsaVerifier = IMLDSAVerifier(_mldsaVerifier);
        _requireWellFormed(_pkBlob);
        pkBlob = _pkBlob;
        pkBlobCodehash = _pkBlob.codehash;
    }

    function executeTransaction(
        address to, uint256 value, bytes calldata data,
        bytes calldata sigEcdsa, bytes calldata sigMldsa
    ) external {
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), nonce, to, value, data));
        _verifyBoth(digest, sigEcdsa, sigMldsa);
        nonce++; // effects before interaction
        (bool ok, ) = to.call{value: value}(data);
        if (!ok) revert CallFailed();
        emit TransactionExecuted(to, value, data);
    }

    /// The new blob address AND its codehash are bound into what both keys sign.
    function rotateKey(address newBlob, bytes calldata sigEcdsa, bytes calldata sigMldsa) external {
        _requireWellFormed(newBlob);
        bytes32 newHash = newBlob.codehash;
        bytes32 digest = keccak256(abi.encode(block.chainid, address(this), nonce, "ROTATE", newBlob, newHash));
        _verifyBoth(digest, sigEcdsa, sigMldsa);
        nonce++;
        address old = pkBlob;
        pkBlob = newBlob;
        pkBlobCodehash = newHash;
        emit KeyRotated(old, newBlob, newHash, block.timestamp);
    }

    function _verifyBoth(bytes32 digest, bytes calldata sigEcdsa, bytes calldata sigMldsa) internal view {
        (address signer, ECDSA.RecoverError err) = digest.toEthSignedMessageHash().tryRecover(sigEcdsa);
        if (err != ECDSA.RecoverError.NoError || signer != ecdsaSigner) revert InvalidECDSASignature();

        address blob = pkBlob;
        // checked on EVERY call: the verifier trusts blob contents and cannot check them itself
        if (blob.code.length != BLOB_SIZE || blob.codehash != pkBlobCodehash) revert BlobIntegrity();

        // ML-DSA signs the 32-byte digest as the message (empty context)
        if (!mldsaVerifier.verify(blob, abi.encodePacked(digest), sigMldsa)) revert InvalidMLDSASignature();
    }

    function _requireWellFormed(address blob) internal view {
        if (blob.code.length != BLOB_SIZE) revert BadBlob();
    }

    receive() external payable {}
}