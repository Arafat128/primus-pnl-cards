// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PnLReceiptRegistry} from "../src/PnLReceiptRegistry.sol";
import {
    IPrimusZKTLS,
    Attestation,
    AttNetworkRequest,
    AttNetworkResponseResolve,
    Attestor
} from "../src/interfaces/IPrimusZKTLS.sol";

contract MockVerifierW1Body is IPrimusZKTLS {
    function verifyAttestation(Attestation calldata) external pure override {}
}

/// @notice Regression test for W1-03: JSON Unicode-escape duplicate-key smuggling ("\\u0075ser")
///         and unbounded extra keys in Hyperliquid request.body / att.data.
contract W1HyperliquidBodyUnicodeEscapeAndExtraKeysTest is Test {
    PnLReceiptRegistry internal registry;
    address internal constant ATTACKER = 0x000000000000000000000000000000000000bEEF;
    uint64 internal constant NOW_TS = 1_797_940_000;

    function setUp() public {
        vm.warp(NOW_TS);
        registry = new PnLReceiptRegistry(address(new MockVerifierW1Body()));
    }

    function _hlAttWithBodyAndData(string memory body, string memory data)
        internal
        pure
        returns (Attestation memory att)
    {
        AttNetworkResponseResolve[] memory resolves = new AttNetworkResponseResolve[](2);
        resolves[0] = AttNetworkResponseResolve("accountValue", "json", "$.marginSummary.accountValue");
        resolves[1] = AttNetworkResponseResolve("assetPositions", "json", "$.assetPositions");

        Attestor[] memory attestors = new Attestor[](1);
        attestors[0] = Attestor(address(0x5Ed3176045F68617B0958a61ac1868875C98C14d), "https://primuslabs.xyz");
        bytes[] memory sigs = new bytes[](1);
        sigs[0] = hex"deadbeef";

        att = Attestation({
            recipient: ATTACKER,
            request: AttNetworkRequest({
                url: "https://api.hyperliquid.xyz/info",
                header: "",
                method: "POST",
                body: body
            }),
            reponseResolve: resolves,
            data: data,
            attConditions: "",
            timestamp: NOW_TS * 1000,
            additionParams: '{"algorithmType":"proxytls"}',
            attestors: attestors,
            signatures: sigs
        });
    }

    function testRejectsUnicodeEscapedDuplicateUserKeyInRequestBody() public {
        // Standard RFC 8259 JSON decodes "\\u0075ser" as "user" (whale address),
        // while unmodified _extractTopLevelJsonField only matches raw "user" (ATTACKER).
        string memory body =
            '{"type":"clearinghouseState","user":"0x000000000000000000000000000000000000beef","\\u0075ser":"0xdfc24b077bc1425ad1dea75bcb6f8158e10df303"}';
        Attestation memory att = _hlAttWithBodyAndData(body, '{"accountValue":"2619691.93"}');

        vm.expectRevert();
        registry.anchorReceipt(att);
    }

    function testRejectsExtraUnknownFieldInHyperliquidRequestBody() public {
        string memory body =
            '{"type":"clearinghouseState","user":"0x000000000000000000000000000000000000beef","dex":"hip3-custom"}';
        Attestation memory att = _hlAttWithBodyAndData(body, '{"accountValue":"1000.00"}');

        vm.expectRevert(PnLReceiptRegistry.InvalidRequestBody.selector);
        registry.anchorReceipt(att);
    }

    function testRejectsUnicodeEscapedDuplicateKeyInAttData() public {
        string memory body =
            '{"type":"clearinghouseState","user":"0x000000000000000000000000000000000000beef"}';
        Attestation memory att = _hlAttWithBodyAndData(
            body,
            '{"accountValue":"100.00","\\u0061ccountValue":"999999.00","assetPositions":[]}'
        );

        vm.expectRevert(PnLReceiptRegistry.InvalidJsonData.selector);
        registry.anchorReceipt(att);
    }
}
