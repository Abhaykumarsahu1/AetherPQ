// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SmartWallet} from "../src/SmartWallet.sol";
import {IMLDSAVerifier} from "../src/IMLDSAVerifier.sol";

contract MockVerifier is IMLDSAVerifier {
    // "valid" signature = keccak256(message)
    function verify(address, bytes calldata message, bytes calldata sig) external pure returns (bool) {
        return sig.length == 32 && bytes32(sig) == keccak256(message);
    }
}

contract SmartWalletTest is Test {
    using ECDSA for bytes32;

    uint256 constant PK = 0xA11CE;
    address signer;
    address blobA = address(0xB10B01);
    address blobB = address(0xB10B02);
    SmartWallet w;
    address bob = address(0xB0B);

    function setUp() public {
        signer = vm.addr(PK);
        vm.etch(blobA, _blob(1));
        vm.etch(blobB, _blob(2));
        w = new SmartWallet(signer, address(new MockVerifier()), blobA);
        vm.deal(address(w), 10 ether);
    }

    function _blob(uint8 fill) internal pure returns (bytes memory b) {
        b = new bytes(20_545);
        for (uint256 i = 1; i < b.length; i += 997) b[i] = bytes1(fill);
    }

    function _txDigest(address to, uint256 v, bytes memory d) internal view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(w), w.nonce(), to, v, d));
    }

    function _sigs(bytes32 digest) internal pure returns (bytes memory e, bytes memory m) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(PK, digest.toEthSignedMessageHash());
        e = abi.encodePacked(r, s, v);
        m = abi.encodePacked(keccak256(abi.encodePacked(digest)));
    }

    function test_transfer_ok() public {
        bytes32 d = _txDigest(bob, 1 ether, "");
        (bytes memory e, bytes memory m) = _sigs(d);
        w.executeTransaction(bob, 1 ether, "", e, m);
        assertEq(bob.balance, 1 ether);
        assertEq(w.nonce(), 1);
    }

    function test_bad_ecdsa_reverts() public {
        bytes32 d = _txDigest(bob, 1 ether, "");
        (, bytes memory m) = _sigs(d);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xBAD, d.toEthSignedMessageHash());
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        w.executeTransaction(bob, 1 ether, "", abi.encodePacked(r, s, v), m);
    }

    function test_garbage_ecdsa_does_not_panic() public {
        bytes32 d = _txDigest(bob, 1 ether, "");
        (, bytes memory m) = _sigs(d);
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        w.executeTransaction(bob, 1 ether, "", hex"1234", m);
    }

    function test_bad_mldsa_reverts() public {
        bytes32 d = _txDigest(bob, 1 ether, "");
        (bytes memory e, ) = _sigs(d);
        vm.expectRevert(SmartWallet.InvalidMLDSASignature.selector);
        w.executeTransaction(bob, 1 ether, "", e, abi.encodePacked(bytes32(uint256(1))));
    }

    function test_replay_reverts() public {
        bytes32 d = _txDigest(bob, 1 ether, "");
        (bytes memory e, bytes memory m) = _sigs(d);
        w.executeTransaction(bob, 1 ether, "", e, m);
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector); // nonce changed
        w.executeTransaction(bob, 1 ether, "", e, m);
    }

    function test_swapped_blob_code_reverts() public {
        vm.etch(blobA, _blob(9)); // same size, different contents
        bytes32 d = _txDigest(bob, 1 ether, "");
        (bytes memory e, bytes memory m) = _sigs(d);
        vm.expectRevert(SmartWallet.BlobIntegrity.selector);
        w.executeTransaction(bob, 1 ether, "", e, m);
    }

    function test_empty_blob_reverts() public {
        vm.etch(blobA, "");
        bytes32 d = _txDigest(bob, 1 ether, "");
        (bytes memory e, bytes memory m) = _sigs(d);
        vm.expectRevert(SmartWallet.BlobIntegrity.selector);
        w.executeTransaction(bob, 1 ether, "", e, m);
    }

    function test_rotate_ok_then_old_blob_gone() public {
        bytes32 d = keccak256(abi.encode(block.chainid, address(w), w.nonce(), "ROTATE", blobB, blobB.codehash));
        (bytes memory e, bytes memory m) = _sigs(d);
        w.rotateKey(blobB, e, m);
        assertEq(w.pkBlob(), blobB);
        assertEq(w.pkBlobCodehash(), blobB.codehash);
        assertEq(w.nonce(), 1);
    }

    function test_rotate_to_wrong_size_reverts() public {
        address bad = address(0xBAD0);
        vm.etch(bad, new bytes(100));
        vm.expectRevert(SmartWallet.BadBlob.selector);
        w.rotateKey(bad, "", "");
    }

    function test_rotate_signature_bound_to_blob() public {
        // signed for blobB, submitted for another blob -> must fail
        address blobC = address(0xB10B03);
        vm.etch(blobC, _blob(3));
        bytes32 d = keccak256(abi.encode(block.chainid, address(w), w.nonce(), "ROTATE", blobB, blobB.codehash));
        (bytes memory e, bytes memory m) = _sigs(d);
        vm.expectRevert(SmartWallet.InvalidECDSASignature.selector);
        w.rotateKey(blobC, e, m);
    }
}